import {randomUUID} from 'node:crypto';
import {sendForSeller} from './seller-email.ts';
import {pool} from './connection.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
const day="to_char(now() at time zone 'utc','YYYY-MM-DD')";
// Generates durable, de-duplicated lifecycle notifications. Each row is keyed by an event key, so
// repeated worker sweeps never duplicate. Staff messages are generic: they never contain customer
// names, emails, credentials or amounts, so they are safe to forward to Discord/Telegram.
export async function queueLifecycleNotices(smtpConfigured=Boolean(process.env.SMTP_HOST&&process.env.SMTP_FROM)){
 const staff=(kind:string,select:string,message:string)=>pool.query(`INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,kind,message,event_key) SELECT organisation_id,seller_id,gen_random_uuid(),'staff','${kind}',$1,event_key FROM (${select}) x ON CONFLICT DO NOTHING`,[message]);
 await staff('payment_failed',`SELECT organisation_id,seller_id,'past_due:'||id||':'||${day} AS event_key FROM recurring_contracts WHERE status='past_due'`,'A recurring customer payment failed. Access is preserved while payment recovery is attempted. Review Payments.');
 // Wallets count thousandths of a credit; the setting people type is in whole credits.
 await staff('low_credit',`SELECT w.organisation_id,w.seller_id,'low_credit:'||${day} AS event_key FROM credit_wallets w JOIN reseller_agreements a USING(organisation_id,seller_id) LEFT JOIN notification_settings s USING(organisation_id,seller_id) WHERE a.mode='credits' AND a.status='active' AND w.balance_units-w.reserved_units<coalesce(s.low_credit_units,20)::bigint*1000`,'Your wholesale credit balance is low. Purchase more credits to keep selling.');
 await staff('reseller_suspended',`SELECT organisation_id,seller_id,'reseller_suspended:'||extract(epoch from coalesce(manual_suspended_at,paid_through))::bigint AS event_key FROM reseller_agreements WHERE manual_suspended_at IS NOT NULL OR (mode='membership' AND paid_through<now())`,'A reseller agreement is suspended. Downstream access that depends on it is suspended until funding is restored.');
 await staff('reseller_suspended',`SELECT a.organisation_id,s.id AS seller_id,'reseller_suspended_admin:'||a.seller_id||':'||extract(epoch from coalesce(a.manual_suspended_at,a.paid_through))::bigint AS event_key FROM reseller_agreements a JOIN sellers s ON s.organisation_id=a.organisation_id AND s.kind='admin' WHERE a.manual_suspended_at IS NOT NULL OR (a.mode='membership' AND a.paid_through<now())`,'A reseller in your organisation is suspended. Review Resellers and Wholesale.');
 await staff('dispute',`SELECT organisation_id,seller_id,'dispute:'||id||':'||state AS event_key FROM payment_disputes WHERE state IN ('open','lost')`,'A customer disputed a payment, or a dispute was lost. Open Payments to see what to do and by when.');
 await staff('provisioning_failed',`SELECT organisation_id,seller_id,'job_failed:'||id AS event_key FROM provider_jobs WHERE state='failed'`,'A provisioning or reconciliation job failed. Paid access is unchanged. Review Operations.');
 await staff('migration',`SELECT organisation_id,batch_seller_id AS seller_id,'migration:'||id||':'||state AS event_key FROM migration_executions WHERE state IN ('completed','needs_review')`,'A server migration finished or needs review. Open Operations for the result.');
 await staff('security',`SELECT a.organisation_id,s.id AS seller_id,'sec-fail:'||a.actor_id||':'||to_char(date_trunc('hour',now()),'YYYY-MM-DD"T"HH24') AS event_key FROM audit_events a JOIN sellers s ON s.organisation_id=a.organisation_id AND s.kind='admin' WHERE a.action IN ('auth.login_failed','auth.mfa_failed') AND a.created_at>now()-interval '1 hour' GROUP BY a.organisation_id,a.actor_id,s.id HAVING count(*)>=5`,'Repeated failed sign-in attempts were detected on an account in your workspace. Review the audit log (security events).');
 await staff('security',`SELECT a.organisation_id,s.id AS seller_id,'sec-mfa:'||a.id AS event_key FROM audit_events a JOIN sellers s ON s.organisation_id=a.organisation_id AND s.kind='admin' WHERE a.action='mfa.disabled' AND a.created_at>now()-interval '7 days'`,'Two-factor authentication was disabled on an account in your workspace. Confirm this was intended.');
 await staff('reconciliation',`SELECT organisation_id,seller_id,'recon:'||id AS event_key FROM reconciliation_findings WHERE state='open'`,'A payment reconciliation difference needs review.');
 // Customer notices: only the customer's own subscription facts, in-app and (when preferred) email.
 // Email is queued when the platform has SMTP, or when this seller has their own verified server.
 const email=`CASE WHEN (${smtpConfigured?'true':'false'} OR EXISTS(SELECT 1 FROM seller_smtp m WHERE m.organisation_id=x.organisation_id AND m.seller_id=x.seller_id AND m.enabled AND m.verified_at IS NOT NULL)) AND coalesce(p.email_enabled,true) THEN 'queued' ELSE 'none' END`;
 const customer=(kind:string,select:string,message:string)=>pool.query(`INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,customer_id,kind,message,event_key,email_state) SELECT x.organisation_id,x.seller_id,gen_random_uuid(),'customer',x.customer_id,'${kind}',${message},x.event_key,${email} FROM (${select}) x LEFT JOIN notification_preferences p ON (p.organisation_id,p.seller_id,p.customer_id)=(x.organisation_id,x.seller_id,x.customer_id) ON CONFLICT DO NOTHING`);
 const window=`s.period_end>now() AND s.period_end<=now()+make_interval(days=>coalesce((SELECT n.expiry_notice_days FROM notification_settings n WHERE n.organisation_id=s.organisation_id AND n.seller_id=s.seller_id),3))`;
 await customer('trial_expiring',`SELECT s.organisation_id,s.seller_id,s.customer_id,'trial:'||s.id||':'||extract(epoch from s.period_end)::bigint AS event_key,s.period_end FROM commercial_subscriptions s WHERE s.state='trial' AND ${window}`,`'Your trial ends on '||to_char(x.period_end,'DD Mon YYYY')||'. Choose a plan to keep access.'`);
 await customer('expiring',`SELECT s.organisation_id,s.seller_id,s.customer_id,'expiry:'||s.id||':'||extract(epoch from s.period_end)::bigint AS event_key,s.period_end FROM commercial_subscriptions s WHERE s.state='paid' AND NOT s.cancel_at_period_end AND ${window} AND NOT EXISTS(SELECT 1 FROM recurring_contracts r WHERE (r.organisation_id,r.seller_id,r.subscription_id)=(s.organisation_id,s.seller_id,s.id) AND r.status='active')`,`'Your subscription ends on '||to_char(x.period_end,'DD Mon YYYY')||'. Renew to keep access.'`);
 await customer('expiring',`SELECT s.organisation_id,s.seller_id,s.customer_id,'expiry_cancelled:'||s.id||':'||extract(epoch from s.period_end)::bigint AS event_key,s.period_end FROM commercial_subscriptions s WHERE s.state='paid' AND s.cancel_at_period_end AND ${window}`,`'Your subscription is cancelled and ends on '||to_char(x.period_end,'DD Mon YYYY')||'. You can restore it before then.'`);
 await customer('payment_failed',`SELECT r.organisation_id,r.seller_id,r.customer_id,'past_due:'||r.id||':'||${day} AS event_key FROM recurring_contracts r WHERE r.status='past_due'`,`'Your latest renewal payment failed. Your paid access continues; please update your payment method.'`);
 await customer('payment_received',`SELECT p.organisation_id,p.seller_id,q.customer_id,'paid:'||p.id AS event_key FROM payment_transactions p JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.id)=(p.organisation_id,p.seller_id,p.checkout_id) WHERE p.settled_at>now()-interval '2 days'`,`'Payment received. Thank you - your access has been updated.'`);
 // Forward staff notices to the seller's own enabled external channels (Discord/Telegram), once each.
 await pool.query(`INSERT INTO notification_outbox(organisation_id,seller_id,id,channel_id,channel_revision,event_key,message) SELECT c.organisation_id,c.seller_id,gen_random_uuid(),c.id,c.revision,'inbox:'||i.id,'PlixFen: '||i.message FROM inbox_notifications i JOIN notification_channels c ON (c.organisation_id,c.seller_id)=(i.organisation_id,i.seller_id) WHERE i.audience='staff' AND c.enabled AND i.created_at>=c.configured_at AND i.kind NOT IN ('migration') ON CONFLICT DO NOTHING`);
}
type Send=(to:string,subject:string,text:string)=>Promise<void>;
export async function sendPlainEmail(to:string,subject:string,text:string){return smtpSend(to,subject,text);}
async function smtpSend(to:string,subject:string,text:string){
 const {default:nodemailer}=await import('nodemailer');const port=Number(process.env.SMTP_PORT??587);
 if(![465,587].includes(port)||!process.env.SMTP_HOST||!process.env.SMTP_USER||!process.env.SMTP_PASSWORD||!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(to))throw Error('smtp_not_configured');
 const t=nodemailer.createTransport({host:process.env.SMTP_HOST,port,secure:port===465,requireTLS:true,auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000});
 try{await t.sendMail({from:process.env.SMTP_FROM,to,subject,text});}finally{t.close();}
}
// True only when the message cannot have reached the server: name not found, connection refused, or sign-in rejected.
const notSent=(e:any)=>e?.code==='EDNS'||e?.code==='EAUTH'||e?.syscall==='connect'||e?.syscall==='getaddrinfo';
// An ambiguous send (worker death mid-delivery) is held for review rather than resent. One that certainly was not sent is tried again for a day.
export async function deliverCustomerEmails(send:Send=smtpSend){
 await pool.query("UPDATE inbox_notifications SET email_state='needs_review',email_lease_until=NULL WHERE email_state='sending' AND email_lease_until<=now()");
 const r=await pool.query("WITH due AS(SELECT organisation_id,seller_id,id FROM inbox_notifications WHERE email_state='queued' AND (email_lease_until IS NULL OR email_lease_until<=now()) ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED) UPDATE inbox_notifications i SET email_state='sending',email_lease_until=now()+interval '2 minutes' FROM due WHERE (i.organisation_id,i.seller_id,i.id)=(due.organisation_id,due.seller_id,due.id) RETURNING i.*");
 // Together, so that one seller's slow mail server does not hold up everyone else's customers.
 await Promise.all(r.rows.map(async n=>{let state='needs_review';try{
  const to=(await pool.query('SELECT c.email FROM customer_accounts c WHERE (c.organisation_id,c.seller_id,c.id)=($1,$2,$3)',[n.organisation_id,n.seller_id,n.customer_id])).rows[0]?.email;
  const pref=(await pool.query('SELECT email_enabled FROM notification_preferences WHERE (organisation_id,seller_id,customer_id)=($1,$2,$3)',[n.organisation_id,n.seller_id,n.customer_id])).rows[0];
  if(!to||pref?.email_enabled===false)state='none';else{await sendForSeller(n.organisation_id,n.seller_id,to,'PlixFen notification',n.email_text??n.message,send);state='sent';}
 }catch(e){if(notSent(e)&&Date.now()-new Date(n.created_at).getTime()<86400000)state='queued';/* anything else is held for review; never blindly resent */}
 await pool.query("UPDATE inbox_notifications SET email_state=$4,email_lease_until=CASE WHEN $4='queued' THEN now()+interval '15 minutes' END WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND email_state='sending'",[n.organisation_id,n.seller_id,n.id,state]);}));
}
async function customerOf(s:Scope){const r=await pool.query("SELECT l.customer_id FROM customer_user_links l JOIN memberships m USING(organisation_id,seller_id,user_id) WHERE l.organisation_id=$1 AND l.seller_id=$2 AND l.user_id=$3 AND m.role='customer'",[s.organisationId,s.sellerId,s.userId]);return r.rows[0]?.customer_id as string|undefined;}
async function audience(s:Scope){const c=await customerOf(s);if(c)return {audience:'customer',customer:c};const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[s.organisationId,s.sellerId,s.userId]);if(!m.rowCount)throw Error('forbidden');return {audience:'staff',customer:null as string|null};}
export async function inboxFor(s:Scope){
 const a=await audience(s);
 const rows=(await pool.query("SELECT id,kind,message,created_at,read_at FROM inbox_notifications WHERE organisation_id=$1 AND seller_id=$2 AND audience=$3 AND customer_id IS NOT DISTINCT FROM $4 ORDER BY created_at DESC LIMIT 100",[s.organisationId,s.sellerId,a.audience,a.customer])).rows;
 const settings=a.audience==='staff'?(await pool.query('SELECT low_credit_units,expiry_notice_days FROM notification_settings WHERE organisation_id=$1 AND seller_id=$2',[s.organisationId,s.sellerId])).rows[0]??{low_credit_units:20,expiry_notice_days:3}:null;
 const pref=a.customer?((await pool.query('SELECT email_enabled FROM notification_preferences WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[s.organisationId,s.sellerId,a.customer])).rows[0]?.email_enabled??true):null;
 return {audience:a.audience,rows,unread:rows.filter(r=>!r.read_at).length,settings:settings as {low_credit_units:number;expiry_notice_days:number}|null,emailEnabled:pref as boolean|null};
}
export async function unreadCount(s:Scope){try{const a=await audience(s);return Number((await pool.query("SELECT count(*) FROM inbox_notifications WHERE organisation_id=$1 AND seller_id=$2 AND audience=$3 AND customer_id IS NOT DISTINCT FROM $4 AND read_at IS NULL",[s.organisationId,s.sellerId,a.audience,a.customer])).rows[0].count);}catch{return 0;}}
export async function markInboxRead(s:Scope){const a=await audience(s);await pool.query("UPDATE inbox_notifications SET read_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND audience=$3 AND customer_id IS NOT DISTINCT FROM $4 AND read_at IS NULL",[s.organisationId,s.sellerId,a.audience,a.customer]);}
export async function setEmailPreference(s:Scope,enabled:boolean){
 const c=await customerOf(s);if(!c)throw Error('forbidden');
 await pool.query('INSERT INTO notification_preferences(organisation_id,seller_id,customer_id,email_enabled) VALUES($1,$2,$3,$4) ON CONFLICT(organisation_id,seller_id,customer_id) DO UPDATE SET email_enabled=excluded.email_enabled,updated_at=now()',[s.organisationId,s.sellerId,c,enabled]);
 await pool.query("UPDATE inbox_notifications SET email_state=CASE WHEN $4 THEN email_state ELSE 'none' END WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND email_state='queued' AND NOT $4",[s.organisationId,s.sellerId,c,enabled]);
}
export async function saveNotificationSettings(s:Scope,lowCredit:number,expiryDays:number){
 const a=await audience(s);if(a.audience!=='staff')throw Error('forbidden');if(!Number.isInteger(lowCredit)||lowCredit<0||lowCredit>1000000||!Number.isInteger(expiryDays)||expiryDays<1||expiryDays>30)throw Error('invalid_settings');
 await pool.query('INSERT INTO notification_settings(organisation_id,seller_id,low_credit_units,expiry_notice_days) VALUES($1,$2,$3,$4) ON CONFLICT(organisation_id,seller_id) DO UPDATE SET low_credit_units=excluded.low_credit_units,expiry_notice_days=excluded.expiry_notice_days,updated_at=now()',[s.organisationId,s.sellerId,lowCredit,expiryDays]);
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'notifications.settings_saved',$4)",[s.organisationId,randomUUID(),s.userId,JSON.stringify({sellerId:s.sellerId})]);
}
