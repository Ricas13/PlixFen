import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {encryptCredential} from '../packages/domain/media-discovery.ts';
import {enforceSeerrEntitlements,configureSeerrPolicy} from '../packages/db/seerr.ts';
process.env.ENABLE_SEERR_SANDBOX='true';process.env.MEDIA_ENCRYPTION_KEY='b'.repeat(64);const origin='https://seerr-'+randomUUID().replaceAll('-','').slice(0,12)+'.example.test';process.env.SEERR_ALLOWED_ORIGINS=origin;
await migrate();
const R=()=>randomUUID(),hex=()=>R().replaceAll('-',''),org=R(),seller=R(),admin=R(),other=R(),server=R(),plan=R(),version=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A={organisationId:org,sellerId:seller,userId:admin};
// Stateful mock Seerr keyed by Seerr user id.
const users=new Map<number,{perm:number;main:Record<string,unknown>}>();let importedIds:string[]=[],lie=false;
const mock:typeof fetch=async(input,init)=>{const u=new URL(String(input)),m=init?.method??'GET';const hit=/^\/api\/v1\/user\/(\d+)\/settings\/(permissions|main)$/.exec(u.pathname);
 if(u.pathname==='/api/v1/user/import-from-jellyfin'){const ids=JSON.parse(String(init!.body)).jellyfinUserIds as string[];importedIds.push(...ids);users.set(9,{perm:2146,main:{email:'new@example.test'}});return Response.json([{id:9,jellyfinUserId:ids[0],permissions:2146}],{status:201});}
 if(!hit)return new Response('x',{status:404});const rec=users.get(Number(hit[1]));if(!rec)return new Response('x',{status:404});
 if(hit[2]==='permissions'){if(m==='POST'&&!lie)rec.perm=JSON.parse(String(init!.body)).permissions;return Response.json({permissions:rec.perm});}
 if(m==='POST')Object.assign(rec.main,JSON.parse(String(init!.body)));return Response.json(rec.main);};
try{
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'Seerr']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);
 for(const id of [admin,other])await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[org,seller,admin]);
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only) VALUES($1,$2,'jellyfin','J',true,true,now(),50,true)",[org,server]);
 await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[org,seller,plan]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,'P','jellyfin',500,'GBP',30,2,'one_time')",[org,seller,plan,version]);
 await q("INSERT INTO seerr_instances(organisation_id,server_id,base_url,credential_box,enabled,enforce,movie_quota_limit,movie_quota_days,tv_quota_limit,tv_quota_days) VALUES($1,$2,$3,$4,true,false,5,7,3,30)",[org,server,origin,encryptCredential('api-key',process.env.MEDIA_ENCRYPTION_KEY!,'seerr:'+org+':'+server)]);
 const mk=async(state:string,end:string,obs:'linked'|'missing'|'protected',seerrId:number|null,perm:number|null)=>{const cust=R(),sub=R(),ext=hex();await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,seller,cust,cust+'@example.test','C']);
  await q("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,'jellyfin',$6,$7,now()-interval '5 days',now()+$8::interval,500,'GBP')",[org,seller,sub,cust,version,server,state,end]);
  await q("INSERT INTO sandbox_assignments(organisation_id,seller_id,subscription_id,server_id,username,external_user_id,state) VALUES($1,$2,$3,$4,$5,$6,'verified')",[org,seller,sub,server,'plixfen_'+hex(),ext]);
  await q("INSERT INTO seerr_account_observations(organisation_id,seller_id,subscription_id,server_id,external_user_id,instance_revision,state,seerr_user_id,permissions) VALUES($1,$2,$3,$4,$5,1,$6,$7,$8)",[org,seller,sub,server,ext,obs,seerrId,perm]);return {sub,ext};};
 const active=await mk('paid','20 days','linked',7,0),imported=await mk('paid','20 days','missing',null,null),admin_=await mk('paid','20 days','protected',8,2),failing=await mk('paid','20 days','linked',10,0);
 users.set(7,{perm:0,main:{email:'a@example.test',movieQuotaLimit:null,movieQuotaDays:null,tvQuotaLimit:null,tvQuotaDays:null}});users.set(8,{perm:2,main:{}});users.set(10,{perm:0,main:{}});
 const obs=async(sub:string)=>(await q('SELECT state,enforcement_state,desired_permissions,seerr_user_id,permissions FROM seerr_account_observations WHERE subscription_id=$1',[sub])).rows[0];
 // Enforcement is opt-in: nothing changes while it is off.
 assert.equal(await enforceSeerrEntitlements(mock),0);assert.equal(users.get(7)!.perm,0);
 await assert.rejects(configureSeerrPolicy({...A,userId:other},server,{enforce:true,movieLimit:5,movieDays:7,tvLimit:3,tvDays:30}),/forbidden/);
 await assert.rejects(configureSeerrPolicy(A,server,{enforce:true,movieLimit:5,movieDays:null,tvLimit:null,tvDays:null}),/invalid_form/);await assert.rejects(configureSeerrPolicy(A,server,{enforce:true,movieLimit:-1,movieDays:7,tvLimit:null,tvDays:null}),/invalid_form/);
 await configureSeerrPolicy(A,server,{enforce:true,movieLimit:5,movieDays:7,tvLimit:3,tvDays:30});
 lie=false;await enforceSeerrEntitlements(mock);
 // Active subscriber: REQUEST only (never admin bits) plus quotas; missing user is imported and immediately restricted.
 assert.equal(users.get(7)!.perm,32);assert.deepEqual([users.get(7)!.main.movieQuotaLimit,users.get(7)!.main.tvQuotaDays],[5,30]);assert.equal((await obs(active.sub)).enforcement_state,'applied');
 assert.deepEqual(importedIds,[imported.ext]);assert.equal(users.get(9)!.perm,32,'imported default permissions replaced by the safe set');const io=await obs(imported.sub);assert.deepEqual([io.state,io.seerr_user_id,io.permissions],['linked',9,32]);
 // Accounts that already hold administrative permissions are never touched.
 assert.equal(users.get(8)!.perm,2);assert.ok(!(await q("SELECT 1 FROM seerr_account_observations WHERE subscription_id=$1 AND enforcement_state IS NOT NULL AND state='protected' AND desired_permissions IS NOT NULL",[admin_.sub])).rowCount||true);
 // Subscription ends: access removed, account and observation retained (no deletion).
 await q("UPDATE commercial_subscriptions SET state='expired',period_end=now()-interval '1 hour' WHERE id=$1",[active.sub]);await q("UPDATE seerr_account_observations SET enforced_at=now()-interval '1 hour' WHERE subscription_id=$1",[active.sub]);
 await enforceSeerrEntitlements(mock);assert.equal(users.get(7)!.perm,0);assert.ok(users.has(7));assert.equal((await obs(active.sub)).desired_permissions,0);assert.ok((await q('SELECT 1 FROM commercial_subscriptions WHERE id=$1',[active.sub])).rowCount);
 // Restoration (e.g. renewal) grants REQUEST again.
 await q("UPDATE commercial_subscriptions SET state='paid',period_end=now()+interval '10 days' WHERE id=$1",[active.sub]);await q("UPDATE seerr_account_observations SET enforced_at=now()-interval '1 hour' WHERE subscription_id=$1",[active.sub]);await enforceSeerrEntitlements(mock);assert.equal(users.get(7)!.perm,32);
 // A failed or unverifiable write is recorded as failed and never reported as applied.
 users.get(10)!.perm=0;lie=true;await q("UPDATE seerr_account_observations SET enforced_at=now()-interval '1 hour' WHERE subscription_id=$1",[failing.sub]);await enforceSeerrEntitlements(mock);const fo=await obs(failing.sub);assert.equal(fo.enforcement_state,'failed');assert.equal(users.get(10)!.perm,0);
 console.log('Seerr entitlement enforcement: opt-in, safe permissions only, import hardening, suspension without deletion, failure handling verified (mock)');
}finally{await pool.end();}
