import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,withSystem} from './connection.ts';
// Erasing a customer ("delete my account"). Personal details (name, email, sign-in, tokens, contact history) are removed or replaced with an anonymous
// placeholder. Financial and audit records stay, because they must be kept, but they no longer point at a person. Refused while a card subscription is
// still renewing, because deleting would not stop the processor charging them.
export type ErasureResult={subscriptionsEnded:number;userAnonymised:boolean;alreadyErased:boolean};
const erasedEmail=(id:string)=>'erased-'+id+'@deleted.invalid';
const tryStep=async(c:PoolClient,name:string,sql:string,args:unknown[])=>{await c.query('SAVEPOINT '+name);try{await c.query(sql,args);await c.query('RELEASE SAVEPOINT '+name);}catch{await c.query('ROLLBACK TO SAVEPOINT '+name);}};
// Runs in the system context on purpose: deciding whether this person still has an account anywhere needs to see their memberships in EVERY organisation, which a request scoped to one organisation cannot. Every query below names the organisation and seller; the caller has already checked who may ask.
export const eraseCustomer=(a:Parameters<typeof eraseCustomerInner>[0])=>withSystem(()=>eraseCustomerInner(a));
async function eraseCustomerInner(a:{organisationId:string;sellerId:string;customerId:string;actorUserId:string;by:'customer'|'admin'}):Promise<ErasureResult>{
 const c=await pool.connect();try{await c.query('BEGIN');
  const cust=await c.query('SELECT id,email FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[a.organisationId,a.sellerId,a.customerId]);if(!cust.rowCount)throw Error('customer_not_found');
  if(String(cust.rows[0].email).endsWith('@deleted.invalid')){await c.query('COMMIT');return {subscriptionsEnded:0,userAnonymised:false,alreadyErased:true};}
  const live=await c.query("SELECT 1 FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND status IN ('awaiting_payment','active','past_due')",[a.organisationId,a.sellerId,a.customerId]);if(live.rowCount)throw Error('cancel_subscription_first');
  // 1. End access now (no refund) and queue the provider clean-up; unlaunched checkouts are released.
  const subs=await c.query("UPDATE commercial_subscriptions SET state='expired',period_end=LEAST(period_end,greatest(now(),period_start+interval '1 millisecond')) WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND state IN ('paid','trial') RETURNING id",[a.organisationId,a.sellerId,a.customerId]);
  for(const s of subs.rows)await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[a.organisationId,a.sellerId,randomUUID(),'erase:'+s.id,JSON.stringify({subscriptionId:s.id})]);
  await c.query("UPDATE checkout_intents SET state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND state='pending' AND launch_started_at IS NULL",[a.organisationId,a.sellerId,a.customerId]);
  // 2. Linked sign-ins for this storefront.
  const users=(await c.query('SELECT user_id FROM customer_user_links WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[a.organisationId,a.sellerId,a.customerId])).rows.map(r=>r.user_id as string);
  let anonymised=false;
  for(const u of users){
   await c.query('DELETE FROM web_sessions WHERE user_id=$1 AND organisation_id=$2 AND seller_id=$3',[u,a.organisationId,a.sellerId]);
   await c.query('DELETE FROM customer_user_links WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND user_id=$4',[a.organisationId,a.sellerId,a.customerId,u]);
   await c.query("DELETE FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='customer'",[a.organisationId,a.sellerId,u]);
   // 3. If this was the person's only account anywhere, the sign-in itself is erased too (the row stays as an anonymous placeholder).
   await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE',[u]);
   if(!(await c.query('SELECT 1 FROM memberships WHERE user_id=$1',[u])).rowCount){
    await c.query('DELETE FROM web_sessions WHERE user_id=$1',[u]);
    for(const [i,t] of ['password_reset_requests','email_verifications','user_totp','user_recovery_codes'].entries())await tryStep(c,'er'+i,'DELETE FROM '+t+' WHERE user_id=$1',[u]);
    await c.query('UPDATE users SET email=$2,password_hash=NULL,email_verified_at=NULL,email_verified_via=NULL WHERE id=$1',[u,erasedEmail(u)]);anonymised=true;
   }
   await tryStep(c,'act','UPDATE portal_activity SET address=NULL,user_agent=NULL WHERE user_id=$1 AND organisation_id=$2',[u,a.organisationId]);
   await tryStep(c,'terms','DELETE FROM terms_acceptances WHERE user_id=$1 AND organisation_id=$2 AND seller_id=$3',[u,a.organisationId,a.sellerId]);
  }
  // The one-time media-account credential (encrypted) is no longer needed once access ends.
  await tryStep(c,'creds',"UPDATE sandbox_assignments SET password_box=NULL WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id IN (SELECT id FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3)",[a.organisationId,a.sellerId,a.customerId]);
  // 4. The customer record and everything addressed to them.
  await c.query('DELETE FROM account_invitations WHERE organisation_id=$1 AND seller_id=$2 AND (customer_id=$3 OR lower(email)=lower($4))',[a.organisationId,a.sellerId,a.customerId,cust.rows[0].email]);
  await tryStep(c,'inbox','DELETE FROM inbox_notifications WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[a.organisationId,a.sellerId,a.customerId]);
  await tryStep(c,'prefs','DELETE FROM notification_preferences WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[a.organisationId,a.sellerId,a.customerId]);
  await tryStep(c,'reports','DELETE FROM problem_reports WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[a.organisationId,a.sellerId,a.customerId]);
  await tryStep(c,'refcode','DELETE FROM referral_codes WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[a.organisationId,a.sellerId,a.customerId]);
  // Someone they invited keeps the days they were promised; only what this person was still owed is dropped.
  await tryStep(c,'refs',"DELETE FROM referrals WHERE organisation_id=$1 AND seller_id=$2 AND friend_id=$3",[a.organisationId,a.sellerId,a.customerId]);
  await tryStep(c,'refowed','UPDATE referrals SET referrer_done_at=coalesce(referrer_done_at,now()) WHERE organisation_id=$1 AND seller_id=$2 AND referrer_id=$3',[a.organisationId,a.sellerId,a.customerId]);
  await c.query("UPDATE customer_accounts SET email=$4,display_name='Erased customer' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[a.organisationId,a.sellerId,a.customerId,erasedEmail(a.customerId)]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'customer.erased',$4)",[a.organisationId,randomUUID(),a.actorUserId,JSON.stringify({by:a.by,subscriptionsEnded:subs.rowCount})]);
  await c.query('COMMIT');return {subscriptionsEnded:subs.rowCount??0,userAnonymised:anonymised,alreadyErased:false};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
// For a signed-in customer: which customer record is theirs in this storefront.
export async function ownCustomerId(org:string,seller:string,user:string){return (await pool.query('SELECT customer_id FROM customer_user_links WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3',[org,seller,user])).rows[0]?.customer_id as string|undefined;}
