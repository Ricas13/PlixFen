import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {auditUser} from '../packages/db/security-audit.ts';
import {queueLifecycleNotices,deliverCustomerEmails,inboxFor,unreadCount,markInboxRead,setEmailPreference,saveNotificationSettings} from '../packages/db/inbox.ts';
await migrate();
const R=()=>randomUUID(),org=R(),adminSeller=R(),reseller=R(),admin=R(),resUser=R(),u1=R(),u2=R(),c1=R(),c2=R(),merchant=R(),server=R(),plan=R(),version=R();
const q=(s:string,a:unknown[]=[])=>pool.query(s,a);const A={organisationId:org,sellerId:adminSeller,userId:admin},RS={organisationId:org,sellerId:reseller,userId:resUser},U1={organisationId:org,sellerId:adminSeller,userId:u1},U2={organisationId:org,sellerId:adminSeller,userId:u2};
const count=async(sql:string,a:unknown[]=[])=>Number((await q(sql,a)).rows[0].count);
try{
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'Inbox']);await q("INSERT INTO sellers VALUES($1,$2,'admin'),($1,$3,'reseller')",[org,adminSeller,reseller]);
 for(const id of [admin,resUser,u1,u2])await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@example.test']);
 await q("INSERT INTO memberships VALUES($1,$2,$3,'admin'),($1,$4,$5,'reseller'),($1,$2,$6,'customer'),($1,$2,$7,'customer')",[org,adminSeller,admin,reseller,resUser,u1,u2]);
 for(const [uid,cid,name] of [[u1,c1,'Alice Secret'],[u2,c2,'Bob Secret']]){await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,adminSeller,cid,uid+'@example.test',name]);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org,adminSeller,cid,uid]);}
 await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe','acct_'||$4,true,'verified')",[org,adminSeller,merchant,merchant.slice(0,12)]);
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only) VALUES($1,$2,'silo','L',true,true,now(),10,true)",[org,server]);
 await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[org,adminSeller,plan]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,'P','silo',600,'GBP',30,2,'one_time')",[org,adminSeller,plan,version]);
 const sub=async(cid:string,state:string,end:string)=>{const id=R();await q("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,'silo',$6,$7,now()-interval '20 days',now()+$8::interval,600,'GBP')",[org,adminSeller,id,cid,version,server,state,end]);return id;};
 await sub(c1,'paid','2 days');await sub(c2,'trial','1 day');
 await q("INSERT INTO reseller_agreements(organisation_id,seller_id,mode,status) VALUES($1,$2,'credits','active')",[org,reseller]);await q('INSERT INTO credit_wallets(organisation_id,seller_id,balance_units,reserved_units) VALUES($1,$2,15000,5000)',[org,reseller]);
 await q("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload,state) VALUES($1,$2,$3,$4,'sandbox_reconcile','{}','failed')",[org,adminSeller,R(),'k'+org]);
 await q("INSERT INTO notification_channels(organisation_id,seller_id,id,kind,credential_box) VALUES($1,$2,$3,'discord','x')",[org,adminSeller,R()]);
 await queueLifecycleNotices(true);const first=await count('SELECT count(*) FROM inbox_notifications WHERE organisation_id=$1',[org]);assert.ok(first>=4);
 await queueLifecycleNotices(true);assert.equal(await count('SELECT count(*) FROM inbox_notifications WHERE organisation_id=$1',[org]),first,'idempotent across sweeps');
 // Customers see only their own notices; staff never see customer notices.
 const i1=await inboxFor(U1),i2=await inboxFor(U2);assert.equal(i1.audience,'customer');assert.ok(i1.rows.some(r=>r.kind==='expiring'));assert.ok(!i1.rows.some(r=>r.kind==='trial_expiring'));assert.ok(i2.rows.some(r=>r.kind==='trial_expiring'));assert.ok(!i2.rows.some(r=>r.kind==='expiring'));
 const staff=await inboxFor(A);assert.equal(staff.audience,'staff');assert.ok(staff.rows.some(r=>r.kind==='provisioning_failed'));assert.ok(!staff.rows.some(r=>/Secret|@example/.test(r.message)),'no customer data in staff notices');
 assert.ok((await inboxFor(RS)).rows.some(r=>r.kind==='low_credit'),'low credit (10 available < 20)');
 await saveNotificationSettings(RS,5,3);await q("DELETE FROM inbox_notifications WHERE organisation_id=$1 AND kind='low_credit'",[org]);await queueLifecycleNotices(true);assert.ok(!(await inboxFor(RS)).rows.some(r=>r.kind==='low_credit'),'threshold respected');
 await assert.rejects(saveNotificationSettings(U1,1,1),/forbidden/);await assert.rejects(setEmailPreference(A,false),/forbidden/);await assert.rejects(inboxFor({...U1,userId:R()}),/forbidden/);
 // External channel forwarding is generic and happens once.
 const outbox=(await q('SELECT message FROM notification_outbox WHERE organisation_id=$1',[org])).rows;assert.ok(outbox.length>=1);assert.ok(outbox.every(o=>o.message.startsWith('PlixFen: ')&&!/Secret|@example/.test(o.message)));
 // Email: sent once; opt-out suppresses; an ambiguous failure is held, never resent.
 const drain=async(send:Parameters<typeof deliverCustomerEmails>[0])=>{for(let i=0;i<30&&await count("SELECT count(*) FROM inbox_notifications WHERE organisation_id=$1 AND email_state='queued'",[org]);i++)await deliverCustomerEmails(send);};
 const sent:string[]=[];await drain(async(to,_s,text)=>{sent.push(to+'|'+text);});assert.ok(sent.length>=2);const before=sent.length;await deliverCustomerEmails(async()=>{throw Error('x');});assert.equal(sent.length,before);
 await setEmailPreference(U2,false);assert.equal((await inboxFor(U2)).emailEnabled,false);
 await q("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,customer_id,kind,message,event_key,email_state) VALUES($1,$2,$3,'customer',$4,'expiring','m','k1','queued')",[org,adminSeller,R(),c1]);
 await drain(async()=>{throw Error('smtp down');});assert.equal(await count("SELECT count(*) FROM inbox_notifications WHERE organisation_id=$1 AND email_state='needs_review'",[org]),1);
 await deliverCustomerEmails(async()=>{sent.push('resent');});assert.ok(!sent.includes('resent'),'ambiguous delivery is not resent');
 // Security events: failed sign-ins (>=5/hour) and MFA removal notify the workspace administrators without naming anyone.
 for(let i=0;i<5;i++)await auditUser(u1,'auth.login_failed');await auditUser(u1,'mfa.disabled');await assert.rejects(auditUser(u1,'bad action!'),/invalid_audit_action/);
 assert.equal(await count("SELECT count(*) FROM audit_events WHERE organisation_id=$1 AND actor_id=$2 AND action='auth.login_failed'",[org,u1]),5);assert.equal(await count("SELECT count(*) FROM audit_events WHERE actor_id=$1 AND organisation_id<>$2",[u1,org]),0);
 await queueLifecycleNotices(true);const sec=(await inboxFor(A)).rows.filter(r=>r.kind==='security');assert.equal(sec.length,2);assert.ok(sec.every(r=>!/@|example|Secret/.test(r.message)));await queueLifecycleNotices(true);assert.equal((await inboxFor(A)).rows.filter(r=>r.kind==='security').length,2,'idempotent');
 // Read state is per audience.
 assert.ok(await unreadCount(U1)>0);await markInboxRead(U1);assert.equal(await unreadCount(U1),0);assert.ok(await unreadCount(U2)>0,'other customers unaffected');
 console.log('Notification lifecycle, de-duplication, audience isolation and email outbox verified');
}finally{await pool.end();}
