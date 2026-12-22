import {randomUUID,createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './connection.ts';
import {computeTax,formatInvoiceNumber,dueDate,dunningAction} from '../domain/invoicing.ts';
export type TaxInput={legalName:string;address:string;registrationNumber:string;taxMode:string;taxRateBps:number;taxLabel:string;taxExemptReason:string;invoicePrefix:string;paymentTermsDays:number;paymentInstructions:string};
async function operator(c:{query:PoolClient['query']},user:string){const r=await c.query('SELECT 1 FROM platform_operators WHERE user_id=$1',[user]);if(!r.rowCount)throw Error('forbidden');}
const fingerprint=(r:any)=>createHash('sha256').update(JSON.stringify([r.legal_name,r.address,r.registration_number??'',r.tax_mode,r.tax_rate_bps,r.tax_label,r.tax_exempt_reason??'',r.invoice_prefix,r.payment_terms_days])).digest('hex');
export async function saveTaxConfig(user:string,i:TaxInput){
 if(!i.legalName.trim()||!i.address.trim()||i.legalName.length>200||i.address.length>500||i.paymentInstructions.length>1000||!['none','exclusive_rate'].includes(i.taxMode)||!/^[A-Z0-9-]{2,12}$/.test(i.invoicePrefix))throw Error('invalid_tax_config');
 if(i.taxMode==='exclusive_rate'&&(!(i.taxRateBps>0&&i.taxRateBps<=10000)||!i.registrationNumber.trim()))throw Error('invalid_tax_config');
 if(i.taxMode==='none'&&!i.taxExemptReason.trim())throw Error('invalid_tax_config');
 const c=await pool.connect();try{await c.query('BEGIN');await operator(c,user);
 // Any change clears verification: no invoice can be issued on unverified tax details.
 await c.query(`INSERT INTO platform_tax_config(singleton,legal_name,address,registration_number,tax_mode,tax_rate_bps,tax_label,tax_exempt_reason,invoice_prefix,payment_terms_days,payment_instructions,updated_by) VALUES(true,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
  ON CONFLICT(singleton) DO UPDATE SET legal_name=excluded.legal_name,address=excluded.address,registration_number=excluded.registration_number,tax_mode=excluded.tax_mode,tax_rate_bps=excluded.tax_rate_bps,tax_label=excluded.tax_label,tax_exempt_reason=excluded.tax_exempt_reason,invoice_prefix=excluded.invoice_prefix,payment_terms_days=excluded.payment_terms_days,payment_instructions=excluded.payment_instructions,updated_by=excluded.updated_by,updated_at=now(),verified_by=NULL,verified_at=NULL,verified_fingerprint=NULL`,
  [i.legalName.trim(),i.address.trim(),i.registrationNumber.trim()||null,i.taxMode,i.taxMode==='none'?0:i.taxRateBps,i.taxLabel.trim()||'Tax',i.taxExemptReason.trim()||null,i.invoicePrefix,i.paymentTermsDays,i.paymentInstructions,user]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) SELECT id,$1,$2,'platform.tax_config_saved','{}' FROM organisations LIMIT 1",[randomUUID(),user]);
 await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Verification is the explicit legal/finance confirmation that the details are correct. With
// PLATFORM_REQUIRE_SECOND_VERIFIER=true a different operator than the last editor must verify.
export async function verifyTaxConfig(user:string){
 const c=await pool.connect();try{await c.query('BEGIN');await operator(c,user);
 const r=await c.query('SELECT * FROM platform_tax_config FOR UPDATE');if(!r.rowCount)throw Error('tax_config_missing');
 if(process.env.PLATFORM_REQUIRE_SECOND_VERIFIER==='true'&&r.rows[0].updated_by===user)throw Error('second_verifier_required');
 await c.query('UPDATE platform_tax_config SET verified_by=$1,verified_at=now(),verified_fingerprint=$2',[user,fingerprint(r.rows[0])]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function taxConfig(user:string){await operator(pool,user);const r=await pool.query('SELECT * FROM platform_tax_config');if(!r.rowCount)return null;const x=r.rows[0];return {...x,verified:Boolean(x.verified_at)&&x.verified_fingerprint===fingerprint(x)};}
export async function issueInvoice(user:string,statementId:string){
 const c=await pool.connect();try{await c.query('BEGIN');await operator(c,user);
 const cfg=(await c.query('SELECT * FROM platform_tax_config FOR SHARE')).rows[0];if(!cfg||!cfg.verified_at||cfg.verified_fingerprint!==fingerprint(cfg))throw Error('tax_config_unverified');
 const st=await c.query("SELECT s.*,o.name AS org_name FROM platform_billing_statements s JOIN organisations o ON o.id=s.organisation_id WHERE s.id=$1 AND s.state='published' FOR UPDATE OF s",[statementId]);if(!st.rowCount)throw Error('statement_not_found');const s=st.rows[0];
 const existing=await c.query("SELECT id FROM platform_invoices WHERE statement_id=$1 AND state<>'void'",[statementId]);if(existing.rowCount){await c.query('COMMIT');return {id:existing.rows[0].id as string,duplicate:true};}
 const subtotal=BigInt(s.total_minor),tax=computeTax(subtotal,cfg.tax_rate_bps),now=new Date();const seq=BigInt((await c.query("SELECT nextval('platform_invoice_seq') AS n")).rows[0].n);
 const id=randomUUID(),number=formatInvoiceNumber(cfg.invoice_prefix,seq,now);
 await c.query('INSERT INTO platform_invoices(organisation_id,id,statement_id,number,currency,subtotal_minor,tax_minor,total_minor,tax_rate_bps,tax_label,issuer,recipient_name,period_start,period_end,issued_at,due_at,payment_instructions) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)',
  [s.organisation_id,id,statementId,number,s.currency,subtotal.toString(),tax.toString(),(subtotal+tax).toString(),cfg.tax_rate_bps,cfg.tax_label,JSON.stringify({legalName:cfg.legal_name,address:cfg.address,registrationNumber:cfg.registration_number,taxExemptReason:cfg.tax_exempt_reason}),s.org_name,s.period_start,s.period_end,now,dueDate(now,cfg.payment_terms_days),cfg.payment_instructions]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'platform.invoice_issued',$4)",[s.organisation_id,randomUUID(),user,JSON.stringify({invoiceId:id,number})]);
 await c.query('COMMIT');return {id,duplicate:false};}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
async function restoreIfClear(c:PoolClient,org:string){
 const open=await c.query("SELECT 1 FROM platform_invoices WHERE organisation_id=$1 AND state='past_due'",[org]);
 if(!open.rowCount)await c.query("UPDATE organisations SET billing_suspended_at=NULL,billing_suspension_reason=NULL WHERE id=$1 AND billing_suspension_reason='nonpayment_auto'",[org]);
}
export async function markInvoicePaid(user:string,invoiceId:string,reference:string){
 if(!reference.trim()||reference.length>200)throw Error('invalid_reference');
 const c=await pool.connect();try{await c.query('BEGIN');await operator(c,user);
 const r=await c.query("UPDATE platform_invoices SET state='paid',paid_at=now(),paid_reference=$2 WHERE id=$1 AND state IN ('issued','past_due') RETURNING organisation_id",[invoiceId,reference.trim()]);if(!r.rowCount)throw Error('invoice_not_payable');
 await restoreIfClear(c,r.rows[0].organisation_id);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'platform.invoice_paid',$4)",[r.rows[0].organisation_id,randomUUID(),user,JSON.stringify({invoiceId})]);
 await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function voidInvoice(user:string,invoiceId:string,reason:string){
 if(!reason.trim()||reason.length>300)throw Error('invalid_reason');
 const c=await pool.connect();try{await c.query('BEGIN');await operator(c,user);
 const r=await c.query("UPDATE platform_invoices SET state='void',voided_at=now(),void_reason=$2 WHERE id=$1 AND state IN ('issued','past_due') RETURNING organisation_id",[invoiceId,reason.trim()]);if(!r.rowCount)throw Error('invoice_not_voidable');
 await restoreIfClear(c,r.rows[0].organisation_id);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'platform.invoice_voided',$4)",[r.rows[0].organisation_id,randomUUID(),user,JSON.stringify({invoiceId})]);
 await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function setTenantPolicy(user:string,org:string,graceDays:number,autoSuspend:boolean){
 if(!Number.isInteger(graceDays)||graceDays<0||graceDays>180)throw Error('invalid_policy');await operator(pool,user);
 await pool.query('INSERT INTO platform_tenant_policy(organisation_id,grace_days,auto_suspend) VALUES($1,$2,$3) ON CONFLICT(organisation_id) DO UPDATE SET grace_days=excluded.grace_days,auto_suspend=excluded.auto_suspend,updated_at=now()',[org,graceDays,autoSuspend]);
}
// Manual suspension/restoration. Suspension stops new sales; existing customers' paid access is never removed.
export async function setTenantSuspension(user:string,org:string,suspended:boolean){
 await operator(pool,user);
 const r=await pool.query(suspended?"UPDATE organisations SET billing_suspended_at=coalesce(billing_suspended_at,now()),billing_suspension_reason='manual' WHERE id=$1":"UPDATE organisations SET billing_suspended_at=NULL,billing_suspension_reason=NULL WHERE id=$1",[org]);if(!r.rowCount)throw Error('tenant_not_found');
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,$4,'{}')",[org,randomUUID(),user,suspended?'platform.tenant_suspended':'platform.tenant_restored']);
}
// Worker: unpaid invoices become past due; optionally suspend new sales after the grace period.
export async function runDunning(now=new Date()){
 const rows=await pool.query("SELECT i.id,i.organisation_id,i.due_at,i.state,coalesce(p.grace_days,14) AS grace,coalesce(p.auto_suspend,false) AS auto FROM platform_invoices i LEFT JOIN platform_tenant_policy p ON p.organisation_id=i.organisation_id WHERE i.state IN ('issued','past_due') AND i.due_at<$1",[now]);
 let changed=0;for(const r of rows.rows){const a=dunningAction(now,new Date(r.due_at),r.state,{graceDays:r.grace,autoSuspend:r.auto});
  if(a==='mark_past_due'||a==='suspend'){if(r.state==='issued'){await pool.query("UPDATE platform_invoices SET state='past_due' WHERE id=$1 AND state='issued'",[r.id]);changed++;}
   // An operator who lifted the suspension after the grace period ended has made a decision; the timer does not overrule it.
   if(a==='suspend'){const u=await pool.query("UPDATE organisations SET billing_suspended_at=coalesce(billing_suspended_at,$2),billing_suspension_reason=coalesce(billing_suspension_reason,'nonpayment_auto') WHERE id=$1 AND billing_suspended_at IS NULL AND NOT EXISTS(SELECT 1 FROM audit_events e WHERE e.organisation_id=$1 AND e.action='platform.tenant_restored' AND e.created_at>$3)",[r.organisation_id,now,new Date(new Date(r.due_at).getTime()+r.grace*86400000)]);if(u.rowCount){changed++;await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,NULL,'platform.tenant_suspended_nonpayment',$3)",[r.organisation_id,randomUUID(),JSON.stringify({invoiceId:r.id})]);}}}}
 return changed;
}
export async function tenantInvoices(org:string,seller:string,user:string){
 const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[org,seller,user]);if(!m.rowCount)throw Error('forbidden');
 const suspended=(await pool.query('SELECT billing_suspended_at FROM organisations WHERE id=$1',[org])).rows[0]?.billing_suspended_at??null;
 return {suspended:suspended as Date|null,invoices:(await pool.query("SELECT id,number,currency,subtotal_minor,tax_minor,total_minor,state,issued_at,due_at,period_start::text,period_end::text FROM platform_invoices WHERE organisation_id=$1 ORDER BY issued_at DESC LIMIT 100",[org])).rows};
}
export async function invoiceFor(org:string,seller:string,user:string,id:string){
 const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[org,seller,user]);if(!m.rowCount)throw Error('forbidden');
 const r=await pool.query('SELECT * FROM platform_invoices WHERE organisation_id=$1 AND id=$2',[org,id]);if(!r.rowCount)throw Error('invoice_not_found');return r.rows[0];
}
export async function platformFinance(user:string){
 await operator(pool,user);
 const invoices=(await pool.query("SELECT i.id,i.organisation_id,o.name,i.number,i.currency,i.total_minor,i.tax_minor,i.state,i.issued_at,i.due_at,s.id AS statement_id FROM platform_invoices i JOIN organisations o ON o.id=i.organisation_id JOIN platform_billing_statements s ON s.id=i.statement_id ORDER BY i.issued_at DESC LIMIT 100")).rows;
 const uninvoiced=(await pool.query("SELECT s.id,s.organisation_id,o.name,s.currency,s.total_minor,s.period_start::text FROM platform_billing_statements s JOIN organisations o ON o.id=s.organisation_id WHERE s.state='published' AND NOT EXISTS(SELECT 1 FROM platform_invoices i WHERE i.statement_id=s.id AND i.state<>'void') ORDER BY s.period_start DESC LIMIT 100")).rows;
 const totals=(await pool.query("SELECT currency,state,sum(total_minor)::text AS total,sum(tax_minor)::text AS tax,count(*)::int AS n FROM platform_invoices GROUP BY currency,state ORDER BY currency,state")).rows;
 const monthly=(await pool.query("SELECT to_char(date_trunc('month',paid_at),'YYYY-MM') AS month,currency,sum(total_minor)::text AS total FROM platform_invoices WHERE state='paid' GROUP BY 1,2 ORDER BY 1 DESC,2 LIMIT 36")).rows;
 const tenants=(await pool.query("SELECT o.id,o.name,o.billing_suspended_at,o.billing_suspension_reason,coalesce(p.grace_days,14) AS grace,coalesce(p.auto_suspend,false) AS auto,(SELECT active_paid_customers FROM platform_usage_daily u WHERE u.organisation_id=o.id ORDER BY day DESC LIMIT 1) AS active FROM organisations o LEFT JOIN platform_tenant_policy p ON p.organisation_id=o.id ORDER BY o.name LIMIT 200")).rows;
 return {invoices,uninvoiced,totals,monthly,tenants};
}
