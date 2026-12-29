import {randomInt,randomUUID} from 'node:crypto';
import {pool,withSystem} from './connection.ts';
import {emailKey} from '../domain/trial-abuse.ts';
import {grantRewardInTx} from './manual-access.ts';
// Refer a friend: a customer shares a link, the friend signs up through it, and once the friend has really paid (and had time to be refunded) both get free days.
// Offered in the administrator's own shop only: free days in a reseller's shop would be access the administrator is never paid for.
type Actor={organisationId:string;sellerId:string;userId:string};
export type ReferralSettings={enabled:boolean;referrerDays:number;friendDays:number;waitDays:number;monthlyLimit:number};
export const DEFAULTS:ReferralSettings={enabled:false,referrerDays:7,friendDays:7,waitDays:3,monthlyLimit:10};
const ALPHABET='abcdefghjkmnpqrstuvwxyz23456789';
export const validCode=(c:string)=>/^[a-z0-9]{10}$/.test(c);
const newCode=()=>Array.from({length:10},()=>ALPHABET[randomInt(ALPHABET.length)]).join('');
const requireAdmin=async(a:Actor)=>{if(!(await pool.query("SELECT 1 FROM memberships m JOIN sellers s ON (s.organisation_id,s.id)=(m.organisation_id,m.seller_id) WHERE m.organisation_id=$1 AND m.seller_id=$2 AND m.user_id=$3 AND m.role='admin' AND s.kind='admin'",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');};
export async function referralSettings(org:string,seller:string):Promise<ReferralSettings>{const r=(await pool.query("SELECT r.* FROM referral_settings r JOIN sellers s ON (s.organisation_id,s.id)=(r.organisation_id,r.seller_id) AND s.kind='admin' WHERE r.organisation_id=$1 AND r.seller_id=$2",[org,seller])).rows[0];return r?{enabled:r.enabled,referrerDays:r.referrer_days,friendDays:r.friend_days,waitDays:r.wait_days,monthlyLimit:r.monthly_limit}:DEFAULTS;}
export async function saveReferralSettings(a:Actor,f:Record<'referrer'|'friend'|'wait'|'limit',string>&{enabled:boolean}){
 await requireAdmin(a);const n=(v:string,min:number,max:number)=>{if(!/^\d{1,3}$/.test(v)||Number(v)<min||Number(v)>max)throw Error('invalid_referral_settings');return Number(v);};
 const v=[n(f.referrer,0,90),n(f.friend,0,90),n(f.wait,0,60),n(f.limit,1,100)];if((v[0]??0)+(v[1]??0)===0)throw Error('invalid_referral_settings');
 await pool.query('INSERT INTO referral_settings(organisation_id,seller_id,enabled,referrer_days,friend_days,wait_days,monthly_limit) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(organisation_id,seller_id) DO UPDATE SET enabled=excluded.enabled,referrer_days=excluded.referrer_days,friend_days=excluded.friend_days,wait_days=excluded.wait_days,monthly_limit=excluded.monthly_limit,updated_at=now()',[a.organisationId,a.sellerId,f.enabled,...v]);
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'referral.settings',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({enabled:f.enabled,referrerDays:v[0],friendDays:v[1],waitDays:v[2],monthlyLimit:v[3]})]);
}
// What the visitor is told on the sign-up page. Null unless the code belongs to this shop and the offer is on; it never says whose code it is.
export const offerFor=(seller:string,code:string)=>withSystem(async()=>{if(!validCode(code))return null;const r=(await pool.query("SELECT s.friend_days FROM referral_codes c JOIN referral_settings s ON (s.organisation_id,s.seller_id)=(c.organisation_id,c.seller_id) JOIN sellers k ON (k.organisation_id,k.id)=(c.organisation_id,c.seller_id) AND k.kind='admin' WHERE c.code=$1 AND c.seller_id=$2 AND s.enabled",[code,seller])).rows[0];return r?{friendDays:r.friend_days as number}:null;});
// Called right after a NEW customer account was made through someone's link. Anything that does not qualify is ignored silently: signing up must never fail because of a referral.
export const captureReferral=(seller:string,email:string,code:string)=>withSystem(async()=>{
 if(!validCode(code))return 'ignored' as const;
 const c=await pool.connect();try{await c.query('BEGIN');
  const r=(await c.query("SELECT c.organisation_id AS org,c.customer_id AS referrer,a.email AS referrer_email,s.referrer_days,s.friend_days,s.wait_days FROM referral_codes c JOIN referral_settings s ON (s.organisation_id,s.seller_id)=(c.organisation_id,c.seller_id) AND s.enabled JOIN sellers k ON (k.organisation_id,k.id)=(c.organisation_id,c.seller_id) AND k.kind='admin' JOIN customer_accounts a ON (a.organisation_id,a.seller_id,a.id)=(c.organisation_id,c.seller_id,c.customer_id) WHERE c.code=$1 AND c.seller_id=$2",[code,seller])).rows[0];
  const friend=r&&(await c.query("SELECT a.id,a.email FROM customer_accounts a WHERE a.organisation_id=$1 AND a.seller_id=$2 AND a.email=$3 AND a.created_at>now()-interval '10 minutes' AND NOT EXISTS(SELECT 1 FROM commercial_subscriptions s WHERE (s.organisation_id,s.seller_id,s.customer_id)=(a.organisation_id,a.seller_id,a.id))",[r.org,seller,email.trim().toLowerCase()])).rows[0];
  // The same person under another spelling of their address (name+2@, dots in Gmail), or an address that already belongs to an earlier customer, earns nothing.
  if(!friend||friend.id===r.referrer||emailKey(friend.email)===emailKey(r.referrer_email)){await c.query('ROLLBACK');return 'ignored' as const;}
  const local='%@'+emailKey(friend.email).split('@').pop();const others=(await c.query("SELECT email FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND id<>$3 AND (email LIKE $4 OR ($5 AND email LIKE '%@googlemail.com'))",[r.org,seller,friend.id,local,local==='%@gmail.com'])).rows;
  if(others.some(o=>emailKey(o.email)===emailKey(friend.email))){await c.query('ROLLBACK');return 'ignored' as const;}
  await c.query("INSERT INTO referrals(organisation_id,seller_id,id,referrer_id,friend_id,referrer_days,friend_days,wait_days,referrer_done_at,friend_done_at) VALUES($1,$2,$3,$4,$5,$6::int,$7::int,$8,CASE WHEN $6::int=0 THEN now() END,CASE WHEN $7::int=0 THEN now() END) ON CONFLICT DO NOTHING",[r.org,seller,randomUUID(),r.referrer,friend.id,r.referrer_days,r.friend_days,r.wait_days]);
  await c.query('COMMIT');return 'recorded' as const;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
});
export type MyReferral={state:string;created_at:Date;referrer_done_at:Date|null;referrer_days:number};
export async function myReferrals(a:Actor){
 const s=await referralSettings(a.organisationId,a.sellerId);const cid=(await pool.query("SELECT l.customer_id FROM customer_user_links l JOIN memberships m USING(organisation_id,seller_id,user_id) WHERE l.organisation_id=$1 AND l.seller_id=$2 AND l.user_id=$3 AND m.role='customer'",[a.organisationId,a.sellerId,a.userId])).rows[0]?.customer_id;if(!cid)throw Error('forbidden');
 const rows=(await pool.query('SELECT state,created_at,referrer_done_at,referrer_days FROM referrals WHERE organisation_id=$1 AND seller_id=$2 AND referrer_id=$3 ORDER BY created_at DESC LIMIT 50',[a.organisationId,a.sellerId,cid])).rows as MyReferral[];
 const mine=(await pool.query('SELECT state,friend_days,friend_done_at FROM referrals WHERE organisation_id=$1 AND seller_id=$2 AND friend_id=$3',[a.organisationId,a.sellerId,cid])).rows[0] as {state:string;friend_days:number;friend_done_at:Date|null}|undefined;
 let code:string|null=null;
 if(s.enabled){for(let i=0;i<5&&!code;i++){await pool.query('INSERT INTO referral_codes(organisation_id,seller_id,customer_id,code) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[a.organisationId,a.sellerId,cid,newCode()]);code=(await pool.query('SELECT code FROM referral_codes WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[a.organisationId,a.sellerId,cid])).rows[0]?.code??null;}}
 return {settings:s,code,rows,mine};
}
export async function adminReferrals(a:Actor){await requireAdmin(a);
 return (await pool.query('SELECT r.id,r.state,r.reason,r.created_at,r.referrer_days,r.friend_days,r.referrer_done_at,r.friend_done_at,x.display_name AS referrer,y.display_name AS friend FROM referrals r JOIN customer_accounts x ON (x.organisation_id,x.seller_id,x.id)=(r.organisation_id,r.seller_id,r.referrer_id) JOIN customer_accounts y ON (y.organisation_id,y.seller_id,y.id)=(r.organisation_id,r.seller_id,r.friend_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 ORDER BY (r.state=\'review\') DESC,r.created_at DESC LIMIT 100',[a.organisationId,a.sellerId])).rows;}
// Approve sends it back to wait for the payment as usual; refuse ends it. Days already given are taken back from the Customers page, like any other free days.
export async function decideReferral(a:Actor,id:string,approve:boolean){await requireAdmin(a);
 const r=await pool.query(approve?"UPDATE referrals SET state='waiting',reason='staff' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='review' RETURNING id":"UPDATE referrals SET state='refused',reason='staff' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state IN ('review','waiting','earned') RETURNING id",[a.organisationId,a.sellerId,id]);if(!r.rowCount)throw Error('referral_not_found');
 await pool.query('INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,$4,$5)',[a.organisationId,randomUUID(),a.userId,approve?'referral.approved':'referral.refused',JSON.stringify({referralId:id})]);}
// The friend's money: a settled card or PayPal payment that was not refunded or disputed, or a payment the administrator recorded by hand. Free grants and trials do not count.
const PAID=`SELECT 1 FROM payment_transactions p JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.id)=(p.organisation_id,p.seller_id,p.checkout_id)
  WHERE q.organisation_id=r.organisation_id AND q.seller_id=r.seller_id AND q.customer_id=r.friend_id AND p.amount_minor>0 AND p.settled_at>=r.created_at AND p.settled_at<=now()-make_interval(days=>r.wait_days)
  AND NOT EXISTS(SELECT 1 FROM payment_refund_totals f WHERE (f.organisation_id,f.seller_id,f.payment_id)=(p.organisation_id,p.seller_id,p.id))
  AND NOT EXISTS(SELECT 1 FROM payment_disputes d WHERE (d.organisation_id,d.seller_id,d.payment_id)=(p.organisation_id,p.seller_id,p.id) AND d.state<>'won')
 UNION ALL SELECT 1 FROM manual_grants g WHERE g.organisation_id=r.organisation_id AND g.seller_id=r.seller_id AND g.customer_id=r.friend_id AND g.kind='payment' AND g.voided_at IS NULL AND g.created_at>=r.created_at AND g.created_at<=now()-make_interval(days=>r.wait_days)`;
// Both people signing in from the same internet connection is not proof of anything (families, flats), so it asks a person instead of refusing.
const SAME_NETWORK=`SELECT 1 FROM portal_activity x JOIN customer_user_links lx ON (lx.organisation_id,lx.seller_id,lx.user_id)=(x.organisation_id,x.seller_id,x.user_id) AND lx.customer_id=r.referrer_id
  JOIN portal_activity y ON y.organisation_id=x.organisation_id AND y.seller_id=x.seller_id AND y.address=x.address JOIN customer_user_links ly ON (ly.organisation_id,ly.seller_id,ly.user_id)=(y.organisation_id,y.seller_id,y.user_id) AND ly.customer_id=r.friend_id
  WHERE x.organisation_id=r.organisation_id AND x.seller_id=r.seller_id AND x.address IS NOT NULL AND x.impersonator_id IS NULL AND y.impersonator_id IS NULL`;
export async function processReferrals(limit=50){
 const paid=await pool.query(`SELECT r.organisation_id AS org,r.seller_id AS seller,r.id,(r.reason IS DISTINCT FROM 'staff' AND EXISTS(${SAME_NETWORK})) AS same FROM referrals r WHERE r.state='waiting' AND EXISTS(${PAID})
  AND (SELECT count(*) FROM referrals k WHERE k.organisation_id=r.organisation_id AND k.seller_id=r.seller_id AND k.referrer_id=r.referrer_id AND k.earned_at>now()-interval '30 days')<coalesce((SELECT s.monthly_limit FROM referral_settings s WHERE s.organisation_id=r.organisation_id AND s.seller_id=r.seller_id),10) ORDER BY r.created_at LIMIT $1`,[limit]);
 let given=0;
 for(const r of paid.rows){
  if(r.same){await pool.query("UPDATE referrals SET state='review',reason='same_network' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='waiting'",[r.org,r.seller,r.id]);
   await pool.query("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,kind,message,event_key) VALUES($1,$2,$3,'staff','referral','A friend referral needs a quick check before free days are given. Open Refer a friend.',$4) ON CONFLICT DO NOTHING",[r.org,r.seller,randomUUID(),'referral:'+r.id]);continue;}
  // The limit is checked again here, one at a time, so a batch cannot run past it.
  await pool.query("UPDATE referrals r SET state='earned',earned_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='waiting' AND (SELECT count(*) FROM referrals k WHERE k.organisation_id=r.organisation_id AND k.seller_id=r.seller_id AND k.referrer_id=r.referrer_id AND k.earned_at>now()-interval '30 days')<coalesce((SELECT s.monthly_limit FROM referral_settings s WHERE s.organisation_id=r.organisation_id AND s.seller_id=r.seller_id),10)",[r.org,r.seller,r.id]);
 }
 await pool.query("UPDATE referrals SET state='done' WHERE state='earned' AND referrer_done_at IS NOT NULL AND friend_done_at IS NOT NULL");
 // Longest untried first, so days that have to wait never keep others from being looked at.
 const due=await pool.query("UPDATE referrals SET tried_at=now() WHERE (organisation_id,seller_id,id) IN (SELECT organisation_id,seller_id,id FROM referrals WHERE state='earned' ORDER BY tried_at NULLS FIRST,earned_at LIMIT $1) RETURNING organisation_id AS org,seller_id AS seller,id",[limit*4]);
 for(const r of due.rows)for(const side of ['friend','referrer'] as const){
  // Each person's days are given in their own transaction: one having to wait (no plan yet, or a card subscription that renews by itself) does not hold up the other.
  const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
   const row=(await c.query("SELECT referrer_id,friend_id,referrer_days,friend_days,referrer_done_at,friend_done_at FROM referrals WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='earned' FOR UPDATE",[r.org,r.seller,r.id])).rows[0];
   if(!row||row[side+'_done_at']){await c.query('ROLLBACK');continue;}
   // Refunded or disputed while the days were still waiting: nobody has really paid, so nothing more is given.
   if(!(await c.query('SELECT 1 FROM referrals r WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.id=$3 AND EXISTS('+PAID+')',[r.org,r.seller,r.id])).rowCount){await c.query("UPDATE referrals SET state='refused',reason='refunded' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[r.org,r.seller,r.id]);await c.query('COMMIT');continue;}
   if(!await grantRewardInTx(c,{organisationId:r.org,sellerId:r.seller},row[side+'_id'],row[side+'_days'],'Refer a friend')){await c.query('ROLLBACK');continue;}
   await c.query("UPDATE referrals SET "+side+"_done_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[r.org,r.seller,r.id]);
   await c.query("UPDATE referrals SET state='done' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND referrer_done_at IS NOT NULL AND friend_done_at IS NOT NULL",[r.org,r.seller,r.id]);
   await c.query("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,customer_id,kind,message,event_key) VALUES($1,$2,$3,'customer',$4,'referral',$5,$6) ON CONFLICT DO NOTHING",[r.org,r.seller,randomUUID(),row[side+'_id'],(side==='friend'?'Welcome! ':'Thank you for bringing a friend! ')+row[side+'_days']+' free days were added to your plan.','referral:'+r.id+':'+side]);
   await c.query('COMMIT');given++;
  }catch(e){await c.query('ROLLBACK').catch(()=>{});console.warn('Referral days will be tried again',(e as {code?:string}).code??'');}finally{c.release();}
 }
 return given;
}
