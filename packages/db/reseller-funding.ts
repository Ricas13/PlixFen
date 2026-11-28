import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
// Sandbox-only administrative grants. This is not payment evidence and must never
// be accepted by a production merchant or production provisioning adapter.
export async function recordResellerTestFunding(actor:Actor,seller:string,kind:'credits'|'membership',amount:number,operation:string,reason:string){
 if(process.env.ENABLE_STRIPE_TEST_CHECKOUT!=='true')throw Error('forbidden_resources');
 if(!uuid.test(operation)||!['credits','membership'].includes(kind)||!Number.isSafeInteger(amount)||amount<=0||amount>(kind==='membership'?3650:100000000)||!reason.trim()||reason.length>250)throw Error('invalid_funding');
 const c=await pool.connect();const scope=[actor.organisationId,seller];try{await c.query('BEGIN');
 const admin=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[actor.organisationId,actor.sellerId,actor.userId]);if(!admin.rowCount)throw Error('forbidden_resources');
 const r=await c.query('SELECT mode FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',scope);if(!r.rowCount||r.rows[0].mode!==kind)throw Error('forbidden_resources');
 const existing=await c.query('SELECT kind,amount,reason FROM reseller_test_funding WHERE organisation_id=$1 AND seller_id=$2 AND operation_id=$3',[...scope,operation]);
 if(existing.rowCount){const x=existing.rows[0];if(x.kind!==kind||Number(x.amount)!==amount||x.reason!==reason)throw Error('funding_conflict');await c.query('COMMIT');return {duplicate:true};}
 await c.query('INSERT INTO reseller_test_funding(organisation_id,seller_id,operation_id,kind,amount,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[...scope,operation,kind,amount,reason,actor.userId]);
 if(kind==='credits'){
 const wallet=await c.query('UPDATE credit_wallets SET balance_units=balance_units+$3 WHERE organisation_id=$1 AND seller_id=$2 RETURNING balance_units',[...scope,amount]);if(!wallet.rowCount)throw Error('forbidden_resources');
 await c.query("INSERT INTO credit_entries(organisation_id,seller_id,operation_key,delta_units,reason) VALUES($1,$2,$3,$4,'sandbox_test_grant')",[...scope,'test-grant:'+operation,amount]);
 await c.query("UPDATE reseller_agreements SET status=CASE WHEN status='pending' THEN 'active' ELSE status END WHERE organisation_id=$1 AND seller_id=$2",scope);
 }else{
 await c.query("UPDATE reseller_agreements SET paid_through=greatest(coalesce(paid_through,now()),now())+($3::integer*interval '1 day'),status=CASE WHEN status='pending' THEN 'active' ELSE status END WHERE organisation_id=$1 AND seller_id=$2",[...scope,amount]);
 }
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'reseller.sandbox_funding_granted',$4)",[actor.organisationId,randomUUID(),actor.userId,JSON.stringify({sellerId:seller,operationId:operation,kind,amount,reason})]);await c.query('COMMIT');return {duplicate:false};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function resellerFundingSummary(org:string,seller:string){
 const r=await pool.query(`SELECT a.mode,a.status,a.manual_suspended_at,a.customer_limit,a.paid_through,w.balance_units,w.reserved_units,(SELECT count(DISTINCT customer_id) FROM (SELECT customer_id FROM commercial_subscriptions WHERE organisation_id=a.organisation_id AND seller_id=a.seller_id AND state='paid' AND period_end>now() UNION ALL SELECT customer_id FROM checkout_intents WHERE organisation_id=a.organisation_id AND seller_id=a.seller_id AND state='pending') x) AS occupied FROM reseller_agreements a LEFT JOIN credit_wallets w USING(organisation_id,seller_id) WHERE a.organisation_id=$1 AND a.seller_id=$2`,[org,seller]);if(!r.rowCount)return null;
 const x=r.rows[0];const fmt=(n:bigint)=> (n/1000n).toString()+'.'+(n%1000n).toString().padStart(3,'0');
 return {mode:String(x.mode),status:String(x.status),manualSuspended:Boolean(x.manual_suspended_at),occupied:Number(x.occupied),customerLimit:x.customer_limit,paidThrough:x.paid_through?new Date(x.paid_through).toISOString().slice(0,10):null,availableCredits:x.balance_units!==null?fmt(BigInt(x.balance_units)-BigInt(x.reserved_units)):null,reservedCredits:x.reserved_units!==null?fmt(BigInt(x.reserved_units)):null};
}
