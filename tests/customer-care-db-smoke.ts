import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {mkTenant} from './support/tenant.ts';
import * as rep from '../packages/db/problem-reports.ts';import * as note from '../packages/db/service-notices.ts';import * as ref from '../packages/db/referrals.ts';
import {deliverCustomerEmails} from '../packages/db/inbox.ts';import {eraseCustomer} from '../packages/db/erasure.ts';import {customerExport} from '../packages/db/exports.ts';import {attentionItems} from '../packages/db/attention.ts';import {grantAccess} from '../packages/db/manual-access.ts';import {registerCustomer} from '../packages/db/identity.ts';
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);const users:string[]=[];
try{
 const cust={organisationId:A.org,sellerId:A.seller,userId:A.cuser},admin=A.actor,other={organisationId:B.org,sellerId:B.seller,userId:B.cuser};
 // ---- problem reports
 const id=await rep.openReport(cust,'playback','Films stop after 2 minutes\u0007 <b>x</b>');
 assert.equal((await rep.myReports(cust))[0]!.messages[0]!.message,'Films stop after 2 minutes <b>x</b>','control characters are dropped, the words are kept as typed');
 assert.equal((await rep.myReports(other)).length,0);
 await assert.rejects(rep.customerReply(other,id,'mine now'),/report_not_found/,'another seller’s customer cannot write in it');await assert.rejects(rep.staffReply(B.actor,id,'hi'),/report_not_found/);await assert.rejects(rep.staffReply(cust,id,'as staff'),/forbidden/);await assert.rejects(rep.staffReports(cust,'waiting'),/forbidden/);
 for(const bad of ['','   ','x'.repeat(2001)])await assert.rejects(rep.openReport(cust,'playback',bad),/invalid_message/);await assert.rejects(rep.openReport(cust,'constructor','x'),/invalid_message/);
 const staffNote=(await q("SELECT message FROM inbox_notifications WHERE organisation_id=$1 AND audience='staff' AND kind='report'",[A.org])).rows;assert.equal(staffNote.length,1);assert.ok(!/Films|Fixture|fx\.test/.test(staffNote[0].message),'the staff notice never carries the customer’s words or name');
 assert.ok((await attentionItems({organisationId:A.org,sellerId:A.seller,role:'admin'})).some(i=>i.key==='problem_reports'&&i.count===1));
 // a reply is emailed in full when email works, and says so honestly when it does not
 assert.equal((await rep.staffReply(admin,id,'Please restart the app.',false)).emailed,false);assert.equal((await rep.staffReply(admin,id,'And tell us if it helps.',true)).emailed,true);
 assert.equal((await rep.myReports(cust))[0]!.state,'answered');
 await q("UPDATE inbox_notifications SET email_state='none' WHERE organisation_id<>$1 AND email_state='queued'",[A.org]);const sent:string[]=[];await deliverCustomerEmails(async(to,_s,text)=>{sent.push(to+'|'+text);});
 assert.equal(sent.length,1);assert.ok(sent[0]!.startsWith(A.cuser+'@fx.test|')&&sent[0]!.includes('And tell us if it helps.'));
 await q('INSERT INTO notification_preferences(organisation_id,seller_id,customer_id,email_enabled) VALUES($1,$2,$3,false)',[A.org,A.seller,A.customer]);assert.equal((await rep.staffReply(admin,id,'third',true)).emailed,false,'a customer who switched emails off is not emailed');
 await rep.setReportClosed(admin,id,true);assert.equal((await rep.reportCounts(admin)).closed,1);await rep.customerReply(cust,id,'Still broken');assert.equal((await rep.staffReports(admin,'waiting')).length,1,'writing back opens it again');
 // the daily limit holds when requests arrive together
 const burst=await Promise.allSettled(Array.from({length:12},(_,i)=>rep.openReport(cust,'other','burst '+i)));assert.equal(burst.filter(r=>r.status==='fulfilled').length,rep.REPORTS_PER_DAY-1);
 // ---- service notices
 await grantAccess(admin,{customerId:A.customer,versionId:A.version,serverId:A.server,days:'30',kind:'comp',method:'',amount:'',currency:'',note:''});
 const empty={organisationId:A.org,sellerId:A.seller,userId:R()};users.push(empty.userId);const idle=await A.extraCustomer('idle-'+A.org.slice(0,8)+'@fx.test');await q('INSERT INTO users(id,email) VALUES($1,$2)',[empty.userId,empty.userId+'@fx.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[A.org,A.seller,empty.userId]);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[A.org,A.seller,idle,empty.userId]);
 const n1=await note.addNotice(admin,{message:'London is down',server:A.server,hours:'2'}),n2=await note.addNotice(admin,{message:'Happy holidays',server:'',hours:'0'});
 assert.deepEqual((await note.noticesForCustomer(cust)).map(n=>n.message).sort(),['Happy holidays','London is down']);assert.deepEqual((await note.noticesForCustomer(empty)).map(n=>n.message),['Happy holidays'],'someone with no plan on that server does not see its notice');assert.equal((await note.noticesForCustomer(other)).length,0);
 // a reseller's customer on the same server sees the administrator's server notice, but not the one meant for the administrator's own customers
 const rs=R(),ru=R(),rcu=R(),rc=R();users.push(ru,rcu);await q("INSERT INTO sellers VALUES($1,$2,'reseller')",[A.org,rs]);await q('INSERT INTO users(id,email) VALUES($1,$2),($3,$4)',[ru,ru+'@fx.test',rcu,rcu+'@fx.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'reseller'),($1,$2,$4,'customer')",[A.org,rs,ru,rcu]);
 await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[A.org,rs,rc,rcu+'@fx.test','R']);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[A.org,rs,rc,rcu]);
 const rp=R(),rv=R();await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[A.org,rs,rp]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,'R plan','silo',600,'GBP',30,2,'one_time')",[A.org,rs,rp,rv]);
 await q("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,'silo',$6,'paid',now(),now()+interval '30 days',600,'GBP')",[A.org,rs,R(),rc,rv,A.server]);
 const rcust={organisationId:A.org,sellerId:rs,userId:rcu},reseller={organisationId:A.org,sellerId:rs,userId:ru};
 assert.deepEqual((await note.noticesForCustomer(rcust)).map(n=>n.message),['London is down']);
 await assert.rejects(note.addNotice(reseller,{message:'x',server:A.server,hours:'2'}),/forbidden/,'a reseller cannot write about a server they were not given');await assert.rejects(note.endNotice(reseller,n1),/notice_not_found/);await assert.rejects(note.addNotice(cust,{message:'x',server:'',hours:'2'}),/forbidden/);
 for(const f of [{message:'',server:'',hours:'2'},{message:'x'.repeat(301),server:'',hours:'2'},{message:'x',server:'',hours:'9999'},{message:'x',server:'',hours:'-1'}])await assert.rejects(note.addNotice(admin,f),/invalid_notice/);
 await q("UPDATE service_notices SET created_at=now()-interval '3 hours',ends_at=now()-interval '1 minute' WHERE id=$1",[n1]);await note.endNotice(admin,n2);assert.equal((await note.noticesForCustomer(cust)).length,0,'it stops by itself at its end time, or when removed');
 // ---- refer a friend
 const settings=(o:Partial<Record<string,string>>={})=>ref.saveReferralSettings(admin,{enabled:true,referrer:'7',friend:'5',wait:'0',limit:'2',...o} as any);
 assert.equal((await ref.myReferrals(cust)).code,null,'off by default');await assert.rejects(ref.saveReferralSettings(reseller,{enabled:true,referrer:'7',friend:'7',wait:'0',limit:'5'}),/forbidden/,'not offered to resellers');
 await assert.rejects(settings({referrer:'0',friend:'0'}),/invalid_referral/);await assert.rejects(settings({referrer:'91'}),/invalid_referral/);await settings();
 const code=(await ref.myReferrals(cust)).code!;assert.ok(ref.validCode(code));assert.equal((await ref.myReferrals(cust)).code,code,'the link does not change');
 assert.deepEqual(await ref.offerFor(A.seller,code),{friendDays:5});assert.equal(await ref.offerFor(B.seller,code),null,'a code works in its own shop only');
 await q('INSERT INTO storefront_registration(organisation_id,seller_id,enabled) VALUES($1,$2,true) ON CONFLICT(organisation_id,seller_id) DO UPDATE SET enabled=true',[A.org,A.seller]);
 const join=async(email:string)=>{assert.equal(await registerCustomer(A.seller,{name:'Friend',email,password:'a long enough password 1',acceptTerms:true}),'created');const row=(await q('SELECT c.id,l.user_id FROM customer_accounts c JOIN customer_user_links l ON l.customer_id=c.id WHERE c.seller_id=$1 AND c.email=$2',[A.seller,email])).rows[0];users.push(row.user_id);return {id:row.id as string,user:row.user_id as string,result:await ref.captureReferral(A.seller,email,code)};};
 const tag=A.org.slice(0,8),stateOf=async(f:string)=>(await q('SELECT state,reason FROM referrals WHERE organisation_id=$1 AND friend_id=$2',[A.org,f])).rows[0];
 assert.equal((await join(A.cuser+'+me@fx.test')).result,'ignored','your own address with a +tag does not count');
 const f1=await join('f1-'+tag+'@fx.test');assert.equal(f1.result,'recorded');assert.equal((await join('f1-'+tag+'+again@fx.test')).result,'ignored','nor does a friend signing up twice');
 assert.equal(await ref.captureReferral(A.seller,'idle-'+tag+'@fx.test',code),'recorded','fixture row is new and has never bought anything');await q("DELETE FROM referrals WHERE friend_id=$1",[idle]);await q("UPDATE customer_accounts SET created_at=now()-interval '1 day' WHERE id=$1",[idle]);assert.equal(await ref.captureReferral(A.seller,'idle-'+tag+'@fx.test',code),'ignored','an existing customer cannot be “referred” later');
 // only real money counts
 const endOf=async(c:string)=>new Date((await q("SELECT max(period_end) AS e FROM commercial_subscriptions WHERE customer_id=$1",[c])).rows[0].e).getTime();
 const comp=(c:string)=>grantAccess(admin,{customerId:c,versionId:A.version,serverId:A.server,days:'30',kind:'comp',method:'',amount:'',currency:'',note:''});
 const merchant=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[A.org,A.seller,merchant,'acct_'+tag]);
 const pay=async(c:string,daysAgo=0)=>{const ck=R(),p=R();await q("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,state,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,'silo','Standard HD',600,'GBP',30,'settled',now())",[A.org,A.seller,ck,c,merchant,A.version,A.server]);await q("INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency,settled_at) VALUES($1,$2,$3,$4,$5,$6,600,'GBP',now()-make_interval(days=>$7))",[A.org,A.seller,p,merchant,ck,'pi_'+p,daysAgo]);return p;};
 await comp(f1.id);await ref.processReferrals();assert.equal((await stateOf(f1.id)).state,'waiting','free access is not a payment');
 const e0=await endOf(A.customer),f0=await endOf(f1.id);await pay(f1.id);await Promise.all([ref.processReferrals(),ref.processReferrals()]);await ref.processReferrals();
 assert.equal((await stateOf(f1.id)).state,'done');assert.equal(Math.round((await endOf(A.customer)-e0)/864e5),7,'the customer gets their days exactly once');assert.equal(Math.round((await endOf(f1.id)-f0)/864e5),5);
 assert.equal((await ref.myReferrals(cust)).rows.length,1);assert.equal((await q("SELECT count(*)::int n FROM manual_grants WHERE organisation_id=$1 AND note='Refer a friend'",[A.org])).rows[0].n,2,'both appear in the customer’s history, so they can be taken back');
 // refunded: nothing. waiting time: respected.
 const f2=await join('f2-'+tag+'@fx.test');await comp(f2.id);const p2=await pay(f2.id);await q("INSERT INTO payment_refund_totals(organisation_id,seller_id,payment_id,external_charge_id,refunded_minor) VALUES($1,$2,$3,'ch_x',600)",[A.org,A.seller,p2]);await ref.processReferrals();assert.equal((await stateOf(f2.id)).state,'waiting');
 await settings({wait:'3'});const f3=await join('f3-'+tag+'@fx.test');await comp(f3.id);await pay(f3.id);await ref.processReferrals();assert.equal((await stateOf(f3.id)).state,'waiting','not before the waiting time is over');
 // same internet connection: a person decides
 await settings({limit:'10'});for(const u of [A.cuser,f3.user])await q("INSERT INTO portal_activity(organisation_id,id,seller_id,user_id,role,method,route,status,address) VALUES($1,$2,$3,$4,'customer','GET','/',200,'203.0.113.9')",[A.org,R(),A.seller,u]);
 await q("UPDATE referrals SET created_at=now()-interval '10 days' WHERE friend_id=$1",[f3.id]);await q("UPDATE payment_transactions SET settled_at=now()-interval '4 days' WHERE organisation_id=$1 AND checkout_id IN (SELECT id FROM checkout_intents WHERE customer_id=$2)",[A.org,f3.id]);
 await ref.processReferrals();assert.deepEqual(await stateOf(f3.id),{state:'review',reason:'same_network'});const rid=(await ref.adminReferrals(admin))[0].id;await assert.rejects(ref.decideReferral(cust,rid,true),/forbidden/);await assert.rejects(ref.decideReferral(B.actor,rid,true),/referral_not_found/);
 await ref.decideReferral(admin,rid,true);await ref.processReferrals();assert.equal((await stateOf(f3.id)).state,'done','approved by hand, it is not held a second time');
 // a card subscription that renews by itself: the days wait until it ends
 const f4=await join('f4-'+tag+'@fx.test');await comp(f4.id);await q("UPDATE referrals SET wait_days=0 WHERE friend_id=$1",[f4.id]);await pay(f4.id);const e1=await endOf(f4.id);
 const ck=(await q('SELECT id FROM checkout_intents WHERE customer_id=$1',[f4.id])).rows[0].id,contract=R();await q("INSERT INTO recurring_contracts(organisation_id,seller_id,id,merchant_id,checkout_id,customer_id,version_id,server_id,provider,external_subscription_id,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'silo',$9,'active')",[A.org,A.seller,contract,merchant,ck,f4.id,A.version,A.server,'sub_'+contract]);
 await ref.processReferrals();assert.equal((await stateOf(f4.id)).state,'earned');assert.equal(await endOf(f4.id),e1);await q("UPDATE recurring_contracts SET status='ended' WHERE id=$1",[contract]);await ref.processReferrals();assert.equal((await stateOf(f4.id)).state,'done');assert.equal(Math.round((await endOf(f4.id)-e1)/864e5),5);
 // the monthly limit: three were counted, so the next one waits
 await settings({limit:'3',wait:'0'});const f5=await join('f5-'+tag+'@fx.test');await comp(f5.id);await pay(f5.id);await ref.processReferrals();assert.equal((await stateOf(f5.id)).state,'waiting');await settings({limit:'4',wait:'0'});await ref.processReferrals();assert.equal((await stateOf(f5.id)).state,'done');
 // ---- download and erase
 const data:any=await customerExport(A.org,A.seller,A.cuser);assert.ok(data.problem_reports.some((r:any)=>r.messages.some((m:any)=>m.message==='Still broken')));assert.ok(data.friends_invited.length>=4&&!JSON.stringify(data.friends_invited).includes('@'),'your own data only: not your friends’ names or addresses');
 await eraseCustomer({organisationId:A.org,sellerId:A.seller,customerId:A.customer,actorUserId:A.admin,by:'admin'});
 assert.equal((await q('SELECT (SELECT count(*) FROM problem_reports WHERE customer_id=$1)::int+(SELECT count(*) FROM problem_messages WHERE user_id=$2)::int+(SELECT count(*) FROM referral_codes WHERE customer_id=$1)::int AS n',[A.customer,A.cuser])).rows[0].n,0,'their words and their link are gone');
 console.log('Customer care checks: problem reports, service notices, refer a friend, export and erasure');
}finally{
 const soft=async(sql:string,a:unknown[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 for(const t of ['problem_reports','service_notices','referrals','referral_codes','referral_settings','notification_preferences','inbox_notifications','recurring_contracts','registration_events','terms_acceptances','storefront_registration'])await soft('DELETE FROM '+t+' WHERE organisation_id=$1',[A.org]);
 await A.cleanup();await B.cleanup();for(const u of users)await soft('DELETE FROM users WHERE id=$1',[u]);await pool.end();
}
