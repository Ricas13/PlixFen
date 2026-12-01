import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
process.env.AUTH_ENCRYPTION_KEY??=randomBytes(32).toString('hex');
const {pool,migrate,withTenant,tenantRlsConfigured}=await import('../packages/db/connection.ts');
const {joinStorefront}=await import('../packages/db/identity.ts');
const {eraseCustomer}=await import('../packages/db/erasure.ts');
const {assignUnmatched}=await import('../packages/db/payment-exceptions.ts');
const {scanWebhookEvents}=await import('../packages/db/developer.ts');
const {startImpersonation}=await import('../packages/db/impersonation.ts');
const {mkTenant}=await import('./support/tenant.ts');
// Regression tests for the findings of the external code audit.
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);
try{
 // ---- a customer record that already exists can only be taken over by someone who proved they own the mailbox
 await q('INSERT INTO storefront_registration(organisation_id,seller_id,enabled,daily_cap) VALUES($1,$2,true,100)',[B.org,B.seller]);
 const victim='victim-'+R().slice(0,8)+'@c.test',imported=await B.extraCustomer(victim,'Imported');
 const attacker=R();await q('INSERT INTO users(id,email) VALUES($1,$2)',[attacker,victim]); // unverified: nobody confirmed this mailbox
 await assert.rejects(joinStorefront(attacker,B.seller,true),/verification_required/);
 assert.equal((await q('SELECT count(*)::int n FROM customer_user_links WHERE customer_id=$1',[imported])).rows[0].n,0,'the imported customer was not linked');
 await q("UPDATE users SET email_verified_at=now(),email_verified_via='platform_mail' WHERE id=$1",[attacker]);assert.equal((await joinStorefront(attacker,B.seller,true)).joined,true,'a verified mailbox may claim its own record');
 // a brand new record for an unverified person is still fine
 const fresh=R();await q('INSERT INTO users(id,email) VALUES($1,$2)',[fresh,'fresh-'+R().slice(0,8)+'@c.test']);assert.equal((await joinStorefront(fresh,B.seller,true)).joined,true);
 // ---- erasing in one storefront must not erase a person who still has an account in another (checked through the restricted tenant role)
 const both=R(),bothEmail='both-'+R().slice(0,8)+'@c.test',ca=await A.extraCustomer(bothEmail,'Both A'),cb=await B.extraCustomer('b-'+bothEmail,'Both B');
 await q('INSERT INTO users(id,email,password_hash,email_verified_at) VALUES($1,$2,$3,now())',[both,bothEmail,'x']);
 for(const [t,c] of [[A,ca],[B,cb]] as const){await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[t.org,t.seller,both]);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[t.org,t.seller,c,both]);}
 const run=()=>eraseCustomer({organisationId:A.org,sellerId:A.seller,customerId:ca,actorUserId:A.admin,by:'admin'});
 const r=tenantRlsConfigured?await withTenant(A.org,run):await run();
 assert.equal(r.userAnonymised,false,'still has an account in the other organisation');
 assert.equal((await q('SELECT email FROM users WHERE id=$1',[both])).rows[0].email,bothEmail,'the shared sign-in is untouched');assert.equal((await q('SELECT count(*)::int n FROM memberships WHERE user_id=$1',[both])).rows[0].n,1);
 console.log(tenantRlsConfigured?'  (erasure checked through the restricted tenant role)':'  (no restricted tenant role here: erasure RLS path not exercised)');
 // ---- two repairs of the same unmatched payment credit it once
 const merchant=R(),ex=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[A.org,A.seller,merchant,'acct_'+R().replaceAll('-','').slice(0,14)]);
 await q("INSERT INTO payment_exceptions(organisation_id,seller_id,id,merchant_id,provider,external_payment_id,kind,amount_minor,currency,detail) VALUES($1,$2,$3,$4,'stripe','pi_audit','unmatched',600,'GBP','')",[A.org,A.seller,ex,merchant]);
 const f={customerId:A.customer,versionId:A.version,serverId:A.server,days:'30'};
 const outcomes=await Promise.allSettled([assignUnmatched(A.actor,ex,f),assignUnmatched(A.actor,ex,f),assignUnmatched(A.actor,ex,f)]);
 assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1,'only one repair succeeds');assert.equal((await q("SELECT count(*)::int n FROM manual_grants WHERE organisation_id=$1 AND kind='payment'",[A.org])).rows[0].n,1,'the money was credited once');
 assert.equal((await q('SELECT state FROM payment_exceptions WHERE id=$1',[ex])).rows[0].state,'resolved');
 // a repair that fails hands the payment back so it can be tried again
 const ex2=R();await q("INSERT INTO payment_exceptions(organisation_id,seller_id,id,merchant_id,provider,external_payment_id,kind,amount_minor,currency,detail) VALUES($1,$2,$3,$4,'stripe','pi_audit2','unmatched',600,'GBP','')",[A.org,A.seller,ex2,merchant]);
 await assert.rejects(assignUnmatched(A.actor,ex2,{...f,versionId:R()}));assert.equal((await q('SELECT state FROM payment_exceptions WHERE id=$1',[ex2])).rows[0].state,'open','still open after a failed repair');
 // ---- webhooks: a busy window is read completely, and reading it twice queues nothing twice
 const ep=R();await q("INSERT INTO webhook_endpoints(organisation_id,seller_id,id,url,secret_box,events,cursor_at,created_by) VALUES($1,$2,$3,'https://hooks.example.com/x','x',ARRAY['customer.created'],now()-interval '2 hours',$4)",[A.org,A.seller,ep,A.admin]);await q("INSERT INTO webhook_cursors(organisation_id,seller_id,endpoint_id,event_type,at,after_id,floor_at) VALUES($1,$2,$3,'customer.created',now()-interval '2 hours','00000000-0000-0000-0000-000000000000',now()-interval '2 hours')",[A.org,A.seller,ep]);
 await q("DELETE FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND email LIKE 'bulk-%'",[A.org,A.seller]);
 await q("INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name,created_at) SELECT $1,$2,gen_random_uuid(),'bulk-'||g||'@c.test','Bulk '||g,now()-interval '1 hour' FROM generate_series(1,450) g",[A.org,A.seller]);
 const count=async()=>(await q("SELECT count(*)::int n FROM webhook_deliveries WHERE endpoint_id=$1 AND event_type='customer.created'",[ep])).rows[0].n;
 await scanWebhookEvents({pageSize:200,maxPages:1});const partial=await count();assert.ok(partial>=200&&partial<460,'a limited pass queues part of a big window');
 await scanWebhookEvents();await scanWebhookEvents();const total=(await q("SELECT count(*)::int n FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND created_at<=now() AND created_at>now()-interval '2 hours' AND email NOT LIKE '%@deleted.invalid'",[A.org,A.seller])).rows[0].n;
 assert.equal(await count(),total,'every event queued exactly once, however many times the window is read');
 // ---- an impersonation never outlives the session it started from
 const raw=randomBytes(32).toString('hex'),th=createHash('sha256').update(raw).digest('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '2 minutes')",[th,'c'.repeat(64),A.org,A.seller,A.admin]);
 const imp=await startImpersonation({userId:A.admin,role:'admin',organisationId:A.org,sellerId:A.seller,platformOperator:false,tokenHash:th},{userId:A.cuser,organisationId:A.org,sellerId:A.seller},'audit regression');
 const kid=(await q('SELECT expires_at,(SELECT expires_at FROM web_sessions WHERE token_hash=$1) AS parent FROM web_sessions WHERE impersonator_user_id=$2',[th,A.admin])).rows[0];assert.ok(new Date(kid.expires_at)<=new Date(kid.parent),'child expiry is no later than the parent');assert.ok(imp.raw);
 console.log('Audit regression checks passed');
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 for(const t of [A,B])for(const tb of ['webhook_deliveries','webhook_endpoints','manual_grants','payment_exceptions','web_sessions','storefront_registration','registration_events','terms_acceptances','audit_events'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[t.org]);
 await A.cleanup();await B.cleanup();await soft("DELETE FROM users WHERE email LIKE '%@c.test' OR email LIKE 'erased-%@deleted.invalid'");await pool.end();
}
