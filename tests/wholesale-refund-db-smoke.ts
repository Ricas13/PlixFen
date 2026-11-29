import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {applyCredit} from '../packages/db/ledger.ts';
import {recordWholesaleRefund,setWholesaleRefundPolicy,resolveWholesaleRefundCase,listWholesaleRefundCases} from '../packages/db/wholesale-refunds.ts';
await migrate();
const org=randomUUID(),adminSeller=randomUUID(),reseller=randomUUID(),admin=randomUUID(),user=randomUUID(),merchant=randomUUID();
const q=(s:string,a:unknown[]=[])=>pool.query(s,a);const A={organisationId:org,userId:admin};
async function purchase(kind:'credits'|'membership',amount:number,price:number){
 const offer=randomUUID(),id=randomUUID();
 await q('INSERT INTO reseller_funding_offers(organisation_id,seller_id,id,kind,amount,price_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7)',[org,reseller,offer,kind,amount,price,'GBP']);
 await q("INSERT INTO reseller_funding_purchases(organisation_id,seller_id,id,offer_id,merchant_seller_id,merchant_id,kind,amount,price_minor,currency,state,external_payment_id,settled_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'GBP','settled',$10,now())",[org,reseller,id,offer,adminSeller,merchant,kind,amount,price,'pi_'+id.slice(0,8)]);
 return (await q('SELECT * FROM reseller_funding_purchases WHERE id=$1',[id])).rows[0];
}
async function refund(p:any,minor:number){const c=await pool.connect();try{await c.query('BEGIN');const r=await recordWholesaleRefund(c,p,BigInt(minor));await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
const wallet=async()=>(await q('SELECT balance_units,reserved_units FROM credit_wallets WHERE organisation_id=$1 AND seller_id=$2',[org,reseller])).rows[0];
try{
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'Wholesale refunds']);await q("INSERT INTO sellers VALUES($1,$2,'admin'),($1,$3,'reseller')",[org,adminSeller,reseller]);
 await q('INSERT INTO users(id,email) VALUES($1,$2),($3,$4)',[admin,admin+'@example.test',user,user+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin'),($1,$4,$5,'reseller')",[org,adminSeller,admin,reseller,user]);
 await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[org,adminSeller,merchant,'acct_'+merchant.slice(0,8)]);
 await q("INSERT INTO reseller_profiles VALUES($1,$2,'Refund reseller')",[org,reseller]);await q("INSERT INTO reseller_agreements(organisation_id,seller_id,mode,status) VALUES($1,$2,'credits','active')",[org,reseller]);
 await q('INSERT INTO credit_wallets(organisation_id,seller_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[org,reseller]);
 await applyCredit({organisationId:org,sellerId:reseller},'fund-'+org,100n,'purchase');
 // Reserved (committed to a customer) credits are never reclaimed; manual policy changes nothing on its own.
 await q('UPDATE credit_wallets SET reserved_units=30 WHERE organisation_id=$1 AND seller_id=$2',[org,reseller]);
 const p1=await purchase('credits',100,1000);
 const first=await refund(p1,500);assert.equal(first.status,'open');assert.equal((await wallet()).balance_units,'100','manual policy never debits automatically');
 assert.equal((await refund(p1,500)).status,'duplicate');assert.equal((await refund(p1,300)).status,'duplicate','out-of-order lower cumulative refund is ignored');
 let cases=(await listWholesaleRefundCases(org)).cases;assert.equal(cases[0].entitlement_units,'50');assert.equal(cases[0].state,'open');
 // Auto policy reclaims only available (unreserved) funds; shortfall stays an explicit open case.
 await setWholesaleRefundPolicy(A,'auto_reclaim_unspent','manual');await assert.rejects(setWholesaleRefundPolicy({...A,userId:user},'manual','manual'),/forbidden/);
 await refund(p1,1000);cases=(await listWholesaleRefundCases(org)).cases;assert.equal(cases[0].entitlement_units,'100');assert.equal(cases[0].reclaimed_units,'70','only unreserved 70 reclaimed');assert.equal(cases[0].state,'open');
 const w=await wallet();assert.equal(w.balance_units,'30');assert.equal(w.reserved_units,'30');assert.equal(await Number((await q("SELECT count(*) FROM credit_entries WHERE organisation_id=$1 AND reason='wholesale_refund_reclaim'",[org])).rows[0].count),1);
 // Resolution requires an administrator; nothing is silently created or cancelled.
 await assert.rejects(resolveWholesaleRefundCase({...A,userId:user},cases[0].id,'write_off'),/forbidden/);
 await assert.rejects(resolveWholesaleRefundCase({organisationId:randomUUID(),userId:admin},cases[0].id,'write_off'),/forbidden|case_not_found/);
 await resolveWholesaleRefundCase(A,cases[0].id,'suspend_reseller');assert.ok((await q('SELECT manual_suspended_at FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2',[org,reseller])).rows[0].manual_suspended_at);
 assert.equal((await listWholesaleRefundCases(org)).cases[0].state,'open','suspension does not resolve the debt');
 const res=await resolveWholesaleRefundCase(A,cases[0].id,'write_off');assert.equal(res.outstanding,0n);
 cases=(await listWholesaleRefundCases(org)).cases;assert.deepEqual([cases[0].state,cases[0].written_off_units],['resolved','30']);
 await assert.rejects(resolveWholesaleRefundCase(A,cases[0].id,'write_off'),/case_not_found/);
 assert.equal((await wallet()).balance_units,'30','write-off never creates credits');
 // History is append-only; the wallet equals the sum of ledger entries.
 assert.equal((await q('SELECT sum(delta_units)::text AS s FROM credit_entries WHERE organisation_id=$1 AND seller_id=$2',[org,reseller])).rows[0].s,'30');
 // Membership: only unused days are shortened.
 await q("UPDATE reseller_agreements SET mode='membership',customer_limit=10,paid_through=now()+interval '10 days',manual_suspended_at=NULL,manual_suspension_reason=NULL WHERE organisation_id=$1 AND seller_id=$2",[org,reseller]);
 await setWholesaleRefundPolicy(A,'manual','auto_shorten_unused');
 const p2=await purchase('membership',30,3000);await refund(p2,3000);
 const m=(await q('SELECT paid_through FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2',[org,reseller])).rows[0];assert.ok(new Date(m.paid_through).getTime()<=Date.now()+86400000,'unused days removed, never below consumed time');
 const mc=(await listWholesaleRefundCases(org)).cases.find(x=>x.kind==='membership')!;assert.equal(mc.reclaimed_units,'9');assert.equal(mc.state,'open','21 consumed days remain as an explicit open case');
 console.log('Wholesale refund policy, reclaim limits, explicit resolution and ledger integrity verified');
}finally{
 await q('DELETE FROM wholesale_refund_cases WHERE organisation_id=$1',[org]).catch(()=>{});await pool.end();
}
