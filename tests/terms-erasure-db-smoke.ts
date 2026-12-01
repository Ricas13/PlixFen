import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {getTerms,saveTerms,pendingTerms,acceptCurrentTerms} from '../packages/db/terms.ts';
import {registerCustomer,joinStorefront} from '../packages/db/identity.ts';
import {eraseCustomer} from '../packages/db/erasure.ts';
import {grantAccess} from '../packages/db/manual-access.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
// Users created by this test (any run) are removed at the end; a clean start avoids clashes with earlier aborted runs.
await q("DELETE FROM users WHERE email LIKE '%@t.test' AND id NOT IN (SELECT user_id FROM memberships)").catch(()=>{});
const A=await mkTenant(q),B=await mkTenant(q);const pw='correct horse battery staple';
try{
 // ---- registration must be open for a storefront to take sign-ups
 await q('INSERT INTO storefront_registration(organisation_id,seller_id,enabled,daily_cap) VALUES($1,$2,true,100)',[A.org,A.seller]);await q('INSERT INTO storefront_registration(organisation_id,seller_id,enabled,daily_cap) VALUES($1,$2,true,100)',[B.org,B.seller]);
 // ---- no terms set: registering needs no agreement
 assert.equal(await registerCustomer(A.seller,{name:'Plain',email:'plain@t.test',password:pw}),'created');assert.equal((await pendingTerms(A.org,A.seller,(await q("SELECT id FROM users WHERE email='plain@t.test'")).rows[0].id)),null);
 // ---- set terms: validated, https only
 for(const bad of ['http://x.test/t','javascript:alert(1)','https://u:p@x.test','not a url','https://x.test/"><b>','https://'+'a'.repeat(300)])await assert.rejects(saveTerms(A.actor,{termsUrl:bad,privacyUrl:''}),/invalid_terms/,bad);
 await assert.rejects(saveTerms({...A.actor,userId:A.cuser},{termsUrl:'https://x.test/t',privacyUrl:''}),/forbidden/);
 await saveTerms(A.actor,{termsUrl:'https://shop.test/terms',privacyUrl:'https://shop.test/privacy'});let t=await getTerms(A.seller);assert.deepEqual([t.termsUrl,t.privacyUrl,t.version],['https://shop.test/terms','https://shop.test/privacy',1]);
 await saveTerms(A.actor,{termsUrl:'https://shop.test/terms',privacyUrl:'https://shop.test/privacy'});assert.equal((await getTerms(A.seller)).version,1,'saving the same links again is not a new version');
 // ---- registering now requires agreement, and records it
 assert.equal(await registerCustomer(A.seller,{name:'Ann',email:'ann@t.test',password:pw}),'terms_required');assert.equal((await q("SELECT count(*)::int AS n FROM users WHERE email='ann@t.test'")).rows[0].n,0,'nothing created without agreement');
 assert.equal(await registerCustomer(A.seller,{name:'Ann',email:'ann@t.test',password:pw,acceptTerms:true}),'created');const ann=(await q("SELECT id FROM users WHERE email='ann@t.test'")).rows[0].id;
 const acc=(await q('SELECT terms_version,terms_url,source FROM terms_acceptances WHERE user_id=$1 AND organisation_id=$2',[ann,A.org])).rows;assert.deepEqual(acc,[{terms_version:1,terms_url:'https://shop.test/terms',source:'register'}]);
 assert.equal(await pendingTerms(A.org,A.seller,ann),null,'agreed to the current version');
 // ---- changed terms ask again; plain (pre-terms) customer is asked too
 await saveTerms(A.actor,{termsUrl:'https://shop.test/terms-2',privacyUrl:'https://shop.test/privacy'});assert.equal((await getTerms(A.seller)).version,2);
 assert.equal((await pendingTerms(A.org,A.seller,ann))?.version,2,'new version: asked again');const plain=(await q("SELECT id FROM users WHERE email='plain@t.test'")).rows[0].id;assert.equal((await pendingTerms(A.org,A.seller,plain))?.version,2,'never agreed: asked');
 assert.equal(await acceptCurrentTerms(A.org,A.seller,ann),true);assert.equal(await pendingTerms(A.org,A.seller,ann),null);assert.equal((await q("SELECT count(*)::int AS n FROM terms_acceptances WHERE user_id=$1",[ann])).rows[0].n,2,'both agreements kept');
 // ---- joining an existing account to a storefront with terms also needs agreement
 const other=(await q("INSERT INTO users(id,email,password_hash) VALUES($1,'joiner@t.test','x') RETURNING id",[R()])).rows[0].id;
 await assert.rejects(joinStorefront(other,A.seller),/terms_required/);assert.equal((await joinStorefront(other,A.seller,true)).joined,true);
 assert.equal((await q("SELECT source FROM terms_acceptances WHERE user_id=$1",[other])).rows[0].source,'join');
 // ---- clearing both links ends the requirement
 await saveTerms(A.actor,{termsUrl:'',privacyUrl:''});assert.equal(await pendingTerms(A.org,A.seller,ann),null);assert.equal(await registerCustomer(A.seller,{name:'Free',email:'free@t.test',password:pw}),'created');
 // ================= erasure
 const custAcct=(await q("SELECT customer_id FROM customer_user_links WHERE user_id=$1",[ann])).rows[0].customer_id as string;
 await q("INSERT INTO portal_activity(organisation_id,id,seller_id,user_id,role,method,route,status,address,user_agent) VALUES($1,$2,$3,$4,'customer','GET','/',200,'203.0.113.9','Mozilla')",[A.org,R(),A.seller,ann]);
 await q("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,customer_id,kind,message,event_key) VALUES($1,$2,$3,'customer',$4,'renewal','Your plan renews soon','e1')",[A.org,A.seller,R(),custAcct]);
 await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",['d'.repeat(64),'c'.repeat(64),A.org,A.seller,ann]);
 // a recurring contract blocks erasure (the processor would keep charging)
 await grantAccess(A.actor,{customerId:custAcct,versionId:A.version,serverId:A.server,days:'20',kind:'comp',method:'',amount:'',currency:'',note:''});
 const subId=(await q('SELECT id FROM commercial_subscriptions WHERE customer_id=$1',[custAcct])).rows[0].id;
 const merchant=R(),checkout=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe','acct_erasetest01',true,'verified')",[A.org,A.seller,merchant]);
 await assert.rejects(eraseCustomer({organisationId:B.org,sellerId:B.seller,customerId:custAcct,actorUserId:B.admin,by:'admin'}),/customer_not_found/,'another tenant cannot erase it');
 const r=await eraseCustomer({organisationId:A.org,sellerId:A.seller,customerId:custAcct,actorUserId:ann,by:'customer'});
 assert.deepEqual(r,{subscriptionsEnded:1,userAnonymised:true,alreadyErased:false});
 const row=(await q('SELECT email,display_name FROM customer_accounts WHERE id=$1',[custAcct])).rows[0];assert.equal(row.display_name,'Erased customer');assert.match(row.email,/^erased-.*@deleted\.invalid$/);
 const user=(await q('SELECT email,password_hash FROM users WHERE id=$1',[ann])).rows[0];assert.match(user.email,/@deleted\.invalid$/);assert.equal(user.password_hash,null);
 assert.equal((await q('SELECT count(*)::int AS n FROM web_sessions WHERE user_id=$1',[ann])).rows[0].n,0,'signed out everywhere');
 assert.equal((await q('SELECT count(*)::int AS n FROM customer_user_links WHERE user_id=$1',[ann])).rows[0].n+(await q('SELECT count(*)::int AS n FROM memberships WHERE user_id=$1',[ann])).rows[0].n,0);
 assert.equal((await q("SELECT count(*)::int AS n FROM inbox_notifications WHERE customer_id=$1",[custAcct])).rows[0].n,0,'inbox cleared');
 const pa=(await q("SELECT address,user_agent FROM portal_activity WHERE user_id=$1",[ann])).rows[0];assert.deepEqual([pa.address,pa.user_agent],[null,null],'IP address and browser removed from activity');
 assert.equal((await q('SELECT state FROM commercial_subscriptions WHERE id=$1',[subId])).rows[0].state,'expired','access ended');assert.ok((await q("SELECT 1 FROM provider_jobs WHERE operation_key=$1",['erase:'+subId])).rowCount,'provider clean-up queued');
 assert.equal((await q("SELECT count(*)::int AS n FROM audit_events WHERE organisation_id=$1 AND action='customer.erased'",[A.org])).rows[0].n,1,'the erasure itself is audited');
 assert.equal((await eraseCustomer({organisationId:A.org,sellerId:A.seller,customerId:custAcct,actorUserId:A.admin,by:'admin'})).alreadyErased,true,'idempotent');
 // a person with another storefront account keeps their sign-in
 await q("INSERT INTO storefront_registration(organisation_id,seller_id,enabled,daily_cap) VALUES($1,$2,true,100) ON CONFLICT DO NOTHING",[B.org,B.seller]);
 await joinStorefront(other,B.seller);const otherCust=(await q('SELECT customer_id FROM customer_user_links WHERE user_id=$1 AND organisation_id=$2',[other,A.org])).rows[0].customer_id;
 const r2=await eraseCustomer({organisationId:A.org,sellerId:A.seller,customerId:otherCust,actorUserId:other,by:'customer'});assert.equal(r2.userAnonymised,false,'still a customer elsewhere: sign-in kept');
 assert.equal((await q('SELECT email FROM users WHERE id=$1',[other])).rows[0].email,'joiner@t.test');assert.equal((await q('SELECT count(*)::int AS n FROM memberships WHERE user_id=$1 AND organisation_id=$2',[other,B.org])).rows[0].n,1);
 // admin-erased customer with no sign-in (e.g. imported)
 const imported=await A.extraCustomer('imported@t.test','Imported');const r3=await eraseCustomer({organisationId:A.org,sellerId:A.seller,customerId:imported,actorUserId:A.admin,by:'admin'});assert.deepEqual([r3.userAnonymised,r3.subscriptionsEnded],[false,0]);assert.match((await q('SELECT email FROM customer_accounts WHERE id=$1',[imported])).rows[0].email,/@deleted\.invalid$/);
 // the one-time provider credential is wiped too
 const sa=(await q('SELECT count(*)::int AS n FROM sandbox_assignments WHERE organisation_id=$1 AND password_box IS NOT NULL AND subscription_id=$2',[A.org,subId])).rows[0].n;assert.equal(sa,0,'no provider credential left for the erased customer');
 console.log('Terms acceptance (register, join, new versions) and customer erasure verified');
}finally{
 const soft=async(sql:string,a:unknown[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 for(const t of [A,B])for(const tb of ['terms_acceptances','registration_events','storefront_registration','seller_branding','merchant_accounts'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[t.org]);
 await A.cleanup();await B.cleanup();
 for(const tb of ['terms_acceptances'])await soft('DELETE FROM '+tb+" WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@t.test' OR email LIKE 'erased-%@deleted.invalid')",[]);
 await soft("DELETE FROM audit_events WHERE actor_id IN (SELECT id FROM users WHERE email LIKE '%@t.test' OR email LIKE 'erased-%@deleted.invalid')",[]);
 await soft("DELETE FROM users WHERE (email LIKE '%@t.test' OR email LIKE 'erased-%@deleted.invalid') AND id NOT IN (SELECT user_id FROM memberships)",[]);
 await pool.end();
}
