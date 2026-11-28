import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {parseChannel,deliverChannel,type Channel} from '../domain/notifications.ts';
import {encryptCredential,decryptCredential} from '../domain/media-discovery.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
const key=()=>process.env.AUTH_ENCRYPTION_KEY??'';
const context=(org:string,seller:string,id:string)=>'notification:'+org+':'+seller+':'+id;
export function notificationsEnabled(){return process.env.ENABLE_NOTIFICATION_SANDBOX==='true'&&/^[a-f0-9]{64}$/i.test(key());}
async function authorized(a:Scope){if(!notificationsEnabled()||!(await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');}
export async function configureNotification(a:Scope,kind:string,secret:string,chatId:string){
 await authorized(a);const config=parseChannel(kind,secret,chatId),c=await pool.connect();try{await c.query('BEGIN');const prior=await c.query('SELECT id FROM notification_channels WHERE organisation_id=$1 AND seller_id=$2 AND kind=$3 FOR UPDATE',[a.organisationId,a.sellerId,kind]);const id=prior.rows[0]?.id??randomUUID();const box=encryptCredential(JSON.stringify(config),key(),context(a.organisationId,a.sellerId,id));
 await c.query("INSERT INTO notification_channels(organisation_id,seller_id,id,kind,credential_box) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organisation_id,seller_id,kind) DO UPDATE SET credential_box=excluded.credential_box,enabled=true,revision=notification_channels.revision+1,configured_at=now()",[a.organisationId,a.sellerId,id,kind,box]);
 await c.query("UPDATE notification_outbox SET state='cancelled' WHERE organisation_id=$1 AND seller_id=$2 AND channel_id=$3 AND state='queued'",[a.organisationId,a.sellerId,id]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function disableNotification(a:Scope,id:string){await authorized(a);await pool.query('UPDATE notification_channels SET enabled=false WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[a.organisationId,a.sellerId,id]);}
export async function queueNotificationTest(a:Scope,id:string){await authorized(a);const r=await pool.query("INSERT INTO notification_outbox(organisation_id,seller_id,id,channel_id,channel_revision,event_key,message) SELECT organisation_id,seller_id,$4,id,revision,$5,'PlixFen sandbox notification test. No real customer data.' FROM notification_channels WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND enabled AND NOT EXISTS(SELECT 1 FROM notification_outbox n WHERE (n.organisation_id,n.seller_id,n.channel_id)=(notification_channels.organisation_id,notification_channels.seller_id,notification_channels.id) AND n.event_key LIKE 'test:%' AND n.created_at>now()-interval '1 minute')",[a.organisationId,a.sellerId,id,randomUUID(),'test:'+randomUUID()]);if(!r.rowCount)throw Error('invalid_form');}
export async function notificationOverview(a:Scope){await authorized(a);const args=[a.organisationId,a.sellerId];return {channels:(await pool.query('SELECT id,kind,enabled FROM notification_channels WHERE organisation_id=$1 AND seller_id=$2 ORDER BY kind',args)).rows,events:(await pool.query('SELECT n.message,n.state,n.created_at,c.kind FROM notification_outbox n JOIN notification_channels c ON (c.organisation_id,c.seller_id,c.id)=(n.organisation_id,n.seller_id,n.channel_id) WHERE n.organisation_id=$1 AND n.seller_id=$2 ORDER BY n.created_at DESC LIMIT 50',args)).rows};}
export async function queuePaymentNotices(){
 if(!notificationsEnabled())return;
 // Only newly settled sandbox payments, scoped to the receiving seller.
 // Never transmit emails, credentials, plan names or payment amounts.
 await pool.query(`INSERT INTO notification_outbox(organisation_id,seller_id,id,channel_id,channel_revision,event_key,message)
 SELECT n.organisation_id,n.seller_id,gen_random_uuid(),n.id,n.revision,'payment:'||p.id,'PlixFen: a sandbox payment has settled. Open Payments for details.'
 FROM notification_channels n JOIN payment_transactions p USING(organisation_id,seller_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.seller_id,p.merchant_id)
 WHERE n.enabled AND m.test_mode AND p.settled_at>=n.configured_at AND NOT EXISTS(SELECT 1 FROM notification_outbox o WHERE (o.organisation_id,o.seller_id,o.channel_id,o.channel_revision,o.event_key)=(n.organisation_id,n.seller_id,n.id,n.revision,'payment:'||p.id))
 ORDER BY p.settled_at LIMIT 100 ON CONFLICT DO NOTHING`);
}
export async function processNotifications(fetcher:typeof fetch=fetch){
 if(!notificationsEnabled())return;
 // Delivery cannot be made exactly-once at the remote endpoint. Never blindly
 // resend an ambiguous delivery; expose it for explicit operator review.
 await pool.query("UPDATE notification_outbox SET state='needs_review' WHERE state='sending' AND lease_until<=now()");
 await pool.query("UPDATE notification_outbox o SET state='cancelled' FROM notification_channels c WHERE (c.organisation_id,c.seller_id,c.id)=(o.organisation_id,o.seller_id,o.channel_id) AND o.state='queued' AND (NOT c.enabled OR c.revision<>o.channel_revision)");
 const r=await pool.query(`WITH due AS(SELECT o.organisation_id,o.seller_id,o.id FROM notification_outbox o JOIN notification_channels c ON (c.organisation_id,c.seller_id,c.id)=(o.organisation_id,o.seller_id,o.channel_id) WHERE o.state='queued' AND c.enabled AND c.revision=o.channel_revision ORDER BY o.created_at LIMIT 5 FOR UPDATE OF o SKIP LOCKED) UPDATE notification_outbox o SET state='sending',lease_until=now()+interval '2 minutes' FROM due WHERE (o.organisation_id,o.seller_id,o.id)=(due.organisation_id,due.seller_id,due.id) RETURNING o.*`);
 for(const o of r.rows){let state='needs_review';try{const c=(await pool.query('SELECT credential_box FROM notification_channels WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND revision=$4 AND enabled',[o.organisation_id,o.seller_id,o.channel_id,o.channel_revision])).rows[0];if(!c)state='cancelled';else{const config=JSON.parse(decryptCredential(c.credential_box,key(),context(o.organisation_id,o.seller_id,o.channel_id))) as Channel;await deliverChannel(config,o.message,fetcher);state='sent';}}catch{/* never expose secrets or retry an uncertain delivery */}await pool.query("UPDATE notification_outbox SET state=$4,sent_at=CASE WHEN $4='sent' THEN now() ELSE NULL END,lease_until=NULL WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='sending'",[o.organisation_id,o.seller_id,o.id,state]);}
}
