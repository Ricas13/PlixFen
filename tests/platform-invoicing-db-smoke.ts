import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {saveTaxConfig,verifyTaxConfig,taxConfig,issueInvoice,markInvoicePaid,voidInvoice,setTenantPolicy,setTenantSuspension,runDunning,tenantInvoices,invoiceFor,platformFinance} from '../packages/db/platform-invoicing.ts';
import {publicCatalogue} from '../packages/db/storefront.ts';
await migrate();
const R=()=>randomUUID(),op=R(),op2=R(),org=R(),seller=R(),admin=R(),other=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const tax={legalName:'PlixFen Ltd',address:'1 Test Street',registrationNumber:'GB123456789',taxMode:'exclusive_rate',taxRateBps:2000,taxLabel:'VAT',taxExemptReason:'',invoicePrefix:'PF',paymentTermsDays:14,paymentInstructions:'Bank transfer'};
const stmt=async(month:string,total:number)=>{const id=R();await q("INSERT INTO platform_billing_rates(organisation_id,period_start,period_end,currency,base_minor,customer_minor,basis,configured_by) VALUES($1,$2::date,($2::date+interval '1 month')::date,'GBP',0,0,'peak',$3) ON CONFLICT DO NOTHING",[org,month,op]);await q("INSERT INTO platform_billing_statements(organisation_id,period_start,id,period_end,currency,basis,base_minor,customer_minor,active_sum,active_peak,days,total_minor,state,published_at,published_by) VALUES($1,$2::date,$3,($2::date+interval '1 month')::date,'GBP','peak',0,0,0,0,30,$4,'published',now(),$5)",[org,month,id,total,op]);return id;};
try{
 await q('DELETE FROM platform_tax_config');
 for(const [id,n] of [[op,'op'],[op2,'op2'],[admin,'admin'],[other,'other']] as const)await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@example.test']);
 await q('INSERT INTO platform_operators(user_id) VALUES($1),($2)',[op,op2]);
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'Invoiced tenant']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[org,seller,admin]);
 const s1=await stmt('2026-01-01',1000);
 // No invoice without verified tax details; non-operators are refused everywhere.
 await assert.rejects(issueInvoice(op,s1),/tax_config_unverified/);await assert.rejects(saveTaxConfig(admin,tax),/forbidden/);await assert.rejects(issueInvoice(admin,s1),/forbidden/);
 for(const bad of [{...tax,taxRateBps:0},{...tax,registrationNumber:''},{...tax,taxMode:'none',taxExemptReason:''},{...tax,invoicePrefix:'x'}])await assert.rejects(saveTaxConfig(op,bad),/invalid_tax_config/);
 await saveTaxConfig(op,tax);assert.equal((await taxConfig(op)).verified,false);await assert.rejects(issueInvoice(op,s1),/tax_config_unverified/);
 await verifyTaxConfig(op);assert.equal((await taxConfig(op)).verified,true);
 process.env.PLATFORM_REQUIRE_SECOND_VERIFIER='true';await saveTaxConfig(op,{...tax,taxLabel:'VAT GB'});await assert.rejects(verifyTaxConfig(op),/second_verifier_required/);await verifyTaxConfig(op2);delete process.env.PLATFORM_REQUIRE_SECOND_VERIFIER;
 // Editing after verification invalidates it.
 await saveTaxConfig(op,{...tax,taxRateBps:2100});await assert.rejects(issueInvoice(op,s1),/tax_config_unverified/);await saveTaxConfig(op,tax);await verifyTaxConfig(op);
 const inv=await issueInvoice(op,s1);assert.equal(inv.duplicate,false);assert.equal((await issueInvoice(op,s1)).duplicate,true,'one invoice per statement');
 const row=(await q('SELECT * FROM platform_invoices WHERE id=$1',[inv.id])).rows[0];assert.deepEqual([row.subtotal_minor,row.tax_minor,row.total_minor,row.state],['1000','200','1200','issued']);assert.match(row.number,/^PF-\d{4}-\d{6}$/);
 // Immutability and finality.
 await assert.rejects(q('UPDATE platform_invoices SET total_minor=1 WHERE id=$1',[inv.id]),/platform_invoice_immutable|violates/);await assert.rejects(q('DELETE FROM platform_invoices WHERE id=$1',[inv.id]),/platform_invoice_immutable/);
 // Tenant admins see only their own invoices; others are refused.
 assert.equal((await tenantInvoices(org,seller,admin)).invoices.length,1);await assert.rejects(tenantInvoices(org,seller,other),/forbidden/);await assert.rejects(invoiceFor(org,seller,other,inv.id),/forbidden/);assert.equal((await invoiceFor(org,seller,admin,inv.id)).number,row.number);
 // Dunning: past due, then auto-suspension after the grace period stops sales but keeps customers.
 await setTenantPolicy(op,org,7,true);
 await q("UPDATE platform_invoices SET due_at=now()-interval '2 days' WHERE id=$1",[inv.id]);await runDunning();assert.equal((await q('SELECT state FROM platform_invoices WHERE id=$1',[inv.id])).rows[0].state,'past_due');assert.equal((await q('SELECT billing_suspended_at FROM organisations WHERE id=$1',[org])).rows[0].billing_suspended_at,null);
 await q("UPDATE platform_invoices SET due_at=now()-interval '9 days' WHERE id=$1",[inv.id]);await runDunning();const sus=(await q('SELECT billing_suspended_at,billing_suspension_reason FROM organisations WHERE id=$1',[org])).rows[0];assert.ok(sus.billing_suspended_at);assert.equal(sus.billing_suspension_reason,'nonpayment_auto');
 assert.deepEqual(await publicCatalogue(seller),{},'suspended tenant cannot sell');assert.equal((await q('SELECT count(*)::int AS n FROM memberships WHERE organisation_id=$1',[org])).rows[0].n,1,'no accounts deleted');
 // Payment restores automatically; paid invoices are final.
 await assert.rejects(markInvoicePaid(admin,inv.id,'x'),/forbidden/);await markInvoicePaid(op,inv.id,'BANK-REF-1');assert.equal((await q('SELECT billing_suspended_at FROM organisations WHERE id=$1',[org])).rows[0].billing_suspended_at,null);
 await assert.rejects(markInvoicePaid(op,inv.id,'again'),/invoice_not_payable/);await assert.rejects(voidInvoice(op,inv.id,'oops'),/invoice_not_voidable/);await assert.rejects(q("UPDATE platform_invoices SET state='issued' WHERE id=$1",[inv.id]),/platform_invoice_final/);
 // Manual suspension is not lifted by payment automation; void restores only automatic suspensions.
 await setTenantSuspension(op,org,true);const s2=await stmt('2026-02-01',500);const inv2=await issueInvoice(op,s2);await voidInvoice(op,inv2.id,'issued in error');assert.ok((await q('SELECT billing_suspended_at FROM organisations WHERE id=$1',[org])).rows[0].billing_suspended_at,'manual suspension persists');
 await setTenantSuspension(op,org,false);assert.equal((await q('SELECT billing_suspended_at FROM organisations WHERE id=$1',[org])).rows[0].billing_suspended_at,null);
 const f=await platformFinance(op);assert.ok(f.invoices.length>=2&&f.totals.some(t=>t.state==='paid'&&t.total==='1200'));await assert.rejects(platformFinance(admin),/forbidden/);
 console.log('Platform invoicing, tax verification gate, immutability, dunning and suspension policy verified');
}finally{await pool.end();}
