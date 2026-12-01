import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './connection.ts';
import {refundEntitlement,outstanding,reclaimable} from '../domain/wholesale-refund.ts';
type Actor={organisationId:string;userId:string};
export type Resolution='reclaim_available'|'write_off'|'recovered_externally'|'suspend_reseller';
async function reclaim(c:PoolClient,k:any,units:bigint,caseId:string){
 if(k.kind==='credits'){
  const w=await c.query('SELECT balance_units,reserved_units FROM credit_wallets WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',[k.organisation_id,k.seller_id]);if(!w.rowCount)return 0n;
  const take=reclaimable(units,BigInt(w.rows[0].balance_units)-BigInt(w.rows[0].reserved_units));if(take===0n)return 0n;
  await c.query('INSERT INTO credit_entries(organisation_id,seller_id,operation_key,delta_units,reason) VALUES($1,$2,$3,$4,$5)',[k.organisation_id,k.seller_id,'wholesale-refund:'+caseId+':'+(BigInt(k.reclaimed_units)+take),(-take).toString(),'wholesale_refund_reclaim']);
  await c.query('UPDATE credit_wallets SET balance_units=balance_units-$3 WHERE organisation_id=$1 AND seller_id=$2',[k.organisation_id,k.seller_id,take.toString()]);return take;
 }
 // Membership: only unused paid days are reclaimed; elapsed time is consumed value.
 const a=await c.query('SELECT paid_through FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',[k.organisation_id,k.seller_id]);const through=a.rows[0]?.paid_through?new Date(a.rows[0].paid_through):null;if(!through)return 0n;
 const unused=BigInt(Math.max(0,Math.floor((through.getTime()-Date.now())/86400000)));const take=reclaimable(units,unused);if(take===0n)return 0n;
 await c.query("UPDATE reseller_agreements SET paid_through=paid_through-($3::int*interval '1 day') WHERE organisation_id=$1 AND seller_id=$2",[k.organisation_id,k.seller_id,Number(take)]);return take;
}
// Called inside the refund-webhook transaction with the cumulative refunded amount. Never creates
// credits, never edits history, never touches customer contracts; unrecoverable value becomes an open case.
export async function recordWholesaleRefund(c:PoolClient,purchase:{organisation_id:string;seller_id:string;id:string;kind:'credits'|'membership';amount:string|number;price_minor:string|number},refundedMinor:bigint){
 const entitlement=refundEntitlement(BigInt(purchase.amount),BigInt(purchase.price_minor),refundedMinor);
 const policy=(await c.query('SELECT credits_mode,membership_mode FROM wholesale_refund_policies WHERE organisation_id=$1',[purchase.organisation_id])).rows[0]??{credits_mode:'manual',membership_mode:'manual'};
 const auto=purchase.kind==='credits'?policy.credits_mode==='auto_reclaim_unspent':policy.membership_mode==='auto_shorten_unused';
 const existing=await c.query('SELECT * FROM wholesale_refund_cases WHERE organisation_id=$1 AND purchase_id=$2 FOR UPDATE',[purchase.organisation_id,purchase.id]);
 if(existing.rowCount&&BigInt(existing.rows[0].refunded_minor)>=refundedMinor)return {status:'duplicate' as const};
 const caseId=existing.rows[0]?.id??randomUUID();
 if(!existing.rowCount)await c.query('INSERT INTO wholesale_refund_cases(organisation_id,seller_id,id,purchase_id,kind,purchased_units,price_minor,refunded_minor,entitlement_units,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[purchase.organisation_id,purchase.seller_id,caseId,purchase.id,purchase.kind,purchase.amount,purchase.price_minor,refundedMinor.toString(),entitlement.toString(),'open']);
 else await c.query("UPDATE wholesale_refund_cases SET refunded_minor=$3,entitlement_units=$4,state='open',updated_at=now() WHERE organisation_id=$1 AND id=$2",[purchase.organisation_id,caseId,refundedMinor.toString(),entitlement.toString()]);
 let k=(await c.query('SELECT * FROM wholesale_refund_cases WHERE organisation_id=$1 AND id=$2',[purchase.organisation_id,caseId])).rows[0];
 let took=0n;if(auto)took=await reclaim(c,k,outstanding({entitlement:BigInt(k.entitlement_units),reclaimed:BigInt(k.reclaimed_units),writtenOff:BigInt(k.written_off_units),recovered:BigInt(k.recovered_units)}),caseId);
 if(took>0n)await c.query('UPDATE wholesale_refund_cases SET reclaimed_units=reclaimed_units+$3,updated_at=now() WHERE organisation_id=$1 AND id=$2',[purchase.organisation_id,caseId,took.toString()]);
 k=(await c.query('SELECT * FROM wholesale_refund_cases WHERE organisation_id=$1 AND id=$2',[purchase.organisation_id,caseId])).rows[0];
 const out=outstanding({entitlement:BigInt(k.entitlement_units),reclaimed:BigInt(k.reclaimed_units),writtenOff:BigInt(k.written_off_units),recovered:BigInt(k.recovered_units)});
 await c.query('UPDATE wholesale_refund_cases SET state=$3 WHERE organisation_id=$1 AND id=$2',[purchase.organisation_id,caseId,out===0n?'resolved':'open']);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,NULL,'wholesale.refund_case',$3)",[purchase.organisation_id,randomUUID(),JSON.stringify({caseId,sellerId:purchase.seller_id,purchaseId:purchase.id,entitlement:entitlement.toString(),reclaimed:took.toString(),outstanding:out.toString(),auto})]);
 return {status:out===0n?'resolved' as const:'open' as const,caseId};
}
async function admin(c:PoolClient,a:Actor){const r=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND user_id=$2 AND role='admin'",[a.organisationId,a.userId]);if(!r.rowCount)throw Error('forbidden');}
export async function setWholesaleRefundPolicy(a:Actor,credits:string,membership:string){
 if(!['manual','auto_reclaim_unspent'].includes(credits)||!['manual','auto_shorten_unused'].includes(membership))throw Error('invalid_policy');
 const c=await pool.connect();try{await c.query('BEGIN');await admin(c,a);
 await c.query('INSERT INTO wholesale_refund_policies(organisation_id,credits_mode,membership_mode) VALUES($1,$2,$3) ON CONFLICT(organisation_id) DO UPDATE SET credits_mode=excluded.credits_mode,membership_mode=excluded.membership_mode,updated_at=now()',[a.organisationId,credits,membership]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'wholesale.refund_policy_set',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({credits,membership})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function resolveWholesaleRefundCase(a:Actor,caseId:string,resolution:Resolution){
 if(!['reclaim_available','write_off','recovered_externally','suspend_reseller'].includes(resolution))throw Error('invalid_resolution');
 const c=await pool.connect();try{await c.query('BEGIN');await admin(c,a);
 const r=await c.query("SELECT * FROM wholesale_refund_cases WHERE organisation_id=$1 AND id=$2 AND state='open' FOR UPDATE",[a.organisationId,caseId]);if(!r.rowCount)throw Error('case_not_found');const k=r.rows[0];
 const out=outstanding({entitlement:BigInt(k.entitlement_units),reclaimed:BigInt(k.reclaimed_units),writtenOff:BigInt(k.written_off_units),recovered:BigInt(k.recovered_units)});
 if(resolution==='reclaim_available'){const took=await reclaim(c,k,out,caseId);await c.query('UPDATE wholesale_refund_cases SET reclaimed_units=reclaimed_units+$3,updated_at=now() WHERE organisation_id=$1 AND id=$2',[a.organisationId,caseId,took.toString()]);}
 else if(resolution==='write_off')await c.query('UPDATE wholesale_refund_cases SET written_off_units=written_off_units+$3,updated_at=now() WHERE organisation_id=$1 AND id=$2',[a.organisationId,caseId,out.toString()]);
 else if(resolution==='recovered_externally')await c.query('UPDATE wholesale_refund_cases SET recovered_units=recovered_units+$3,updated_at=now() WHERE organisation_id=$1 AND id=$2',[a.organisationId,caseId,out.toString()]);
 else await c.query("UPDATE reseller_agreements SET manual_suspended_at=coalesce(manual_suspended_at,now()),manual_suspension_reason='Wholesale refund reconciliation' WHERE organisation_id=$1 AND seller_id=$2",[a.organisationId,k.seller_id]);
 const after=(await c.query('SELECT * FROM wholesale_refund_cases WHERE organisation_id=$1 AND id=$2',[a.organisationId,caseId])).rows[0];
 const left=outstanding({entitlement:BigInt(after.entitlement_units),reclaimed:BigInt(after.reclaimed_units),writtenOff:BigInt(after.written_off_units),recovered:BigInt(after.recovered_units)});
 await c.query('UPDATE wholesale_refund_cases SET state=$3 WHERE organisation_id=$1 AND id=$2',[a.organisationId,caseId,left===0n?'resolved':'open']);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'wholesale.refund_case_resolved',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({caseId,resolution,outstandingAfter:left.toString()})]);
 await c.query('COMMIT');return {outstanding:left};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function listWholesaleRefundCases(organisationId:string){
 const r=await pool.query("SELECT k.id,k.seller_id,p.name,k.kind,k.purchased_units,k.refunded_minor,k.price_minor,k.entitlement_units,k.reclaimed_units,k.written_off_units,k.recovered_units,k.state FROM wholesale_refund_cases k LEFT JOIN reseller_profiles p ON (p.organisation_id,p.seller_id)=(k.organisation_id,k.seller_id) WHERE k.organisation_id=$1 ORDER BY k.state,k.updated_at DESC LIMIT 100",[organisationId]);
 const pol=(await pool.query('SELECT credits_mode,membership_mode FROM wholesale_refund_policies WHERE organisation_id=$1',[organisationId])).rows[0]??{credits_mode:'manual',membership_mode:'manual'};
 return {policy:pol as {credits_mode:string;membership_mode:string},cases:r.rows};
}
