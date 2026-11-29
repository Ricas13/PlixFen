import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {encryptCredential} from '../packages/domain/media-discovery.ts';
import {liveStreams,streamAction} from '../packages/db/streams.ts';
import {recordActivity,searchActivity,workspaceUsers} from '../packages/db/activity.ts';
process.env.MEDIA_ENCRYPTION_KEY='b'.repeat(64);process.env.MEDIA_ALLOWED_ORIGINS='https://media.example.test';
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),adminA=R(),adminB=R(),cust=R(),srvA=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const actor=(o:string,s:string,u:string)=>({organisationId:o,sellerId:s,userId:u});
try{
 for(const [o,s,u] of [[A,sa,adminA],[B,sb,adminB]] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Str '+o.slice(0,4)]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[o,s,u]);}
 await q('INSERT INTO users(id,email) VALUES($1,$2)',[cust,cust+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[A,sa,cust]);
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,base_url,encrypted_api_key,external_server_id) VALUES($1,$2,'jellyfin','Main',true,'https://media.example.test',$3,'ext')",[A,srvA,encryptCredential('secret-key',process.env.MEDIA_ENCRYPTION_KEY!,A+':'+srvA)]);
 const sessions=[{Id:'sess1',UserName:'ann',NowPlayingItem:{Name:'Film'},PlayState:{IsPaused:false}}];const posts:string[]=[];
 const f=(async(u:string,i:RequestInit)=>{if(i.method==='POST'){posts.push(String(u));assert.equal(new Headers(i.headers).get('X-Emby-Token'),'secret-key');return new Response(null,{status:204});}return new Response(JSON.stringify(sessions),{status:200});}) as unknown as typeof fetch;
 const live=await liveStreams(actor(A,sa,adminA),f);assert.equal(live.length,1);assert.equal(live[0]!.streams[0]!.user,'ann');assert.deepEqual([...live[0]!.actions],['pause','resume','stop','message']);
 await assert.rejects(liveStreams(actor(A,sa,cust),f),/forbidden/);assert.deepEqual(await liveStreams(actor(B,sb,adminB),f),[],'other workspaces see nothing');
 await assert.rejects(streamAction(actor(B,sb,adminB),srvA,'sess1','stop',undefined,f),/server_not_found|forbidden/);
 await streamAction(actor(A,sa,adminA),srvA,'sess1','pause',undefined,f);await streamAction(actor(A,sa,adminA),srvA,'sess1','message','Hello there',f);assert.deepEqual(posts,['https://media.example.test/Sessions/sess1/Playing/Pause','https://media.example.test/Sessions/sess1/Message']);
 await assert.rejects(streamAction(actor(A,sa,adminA),srvA,'nope','stop',undefined,f),/stream_not_found/);
 const audit=(await q("SELECT action,metadata FROM audit_events WHERE organisation_id=$1 AND action LIKE 'stream.%' ORDER BY created_at",[A])).rows;assert.deepEqual(audit.map(a=>a.action),['stream.pause','stream.message','stream.action_failed']);assert.equal(audit[1]!.metadata.message,'Hello there');assert.ok(!JSON.stringify(audit).includes('secret-key'));
 // Activity log: scoped, filterable, admin only, normalised.
 const ev=(o:string,s:string,u:string,role:string,method:string,path:string,status=200)=>recordActivity({organisationId:o,sellerId:s,userId:u,role,method,path,status,address:'203.0.113.9',userAgent:'TestAgent/1.0'});
 await ev(A,sa,adminA,'admin','GET','/plans');await ev(A,sa,adminA,'admin','POST','/plans/create',303);await ev(A,sa,cust,'customer','GET','/shop/'+sa+'/register',404);await ev(A,sa,cust,'customer','GET','/styles.css');await ev(B,sb,adminB,'admin','GET','/servers');
 const all=await searchActivity(A,sa,adminA,{});assert.equal(all.length,3,'assets ignored, other workspace excluded');assert.ok(all.every(r=>r.address==='203.0.113.9'));
 assert.equal((await searchActivity(A,sa,adminA,{user:cust})).length,1);assert.equal((await searchActivity(A,sa,adminA,{method:'POST'})).length,1);assert.equal((await searchActivity(A,sa,adminA,{errorsOnly:true}))[0]!.route,'/shop/:id/register');assert.equal((await searchActivity(A,sa,adminA,{route:'/pl'})).length,2);
 await assert.rejects(searchActivity(A,sa,cust,{}),/forbidden/);await assert.rejects(searchActivity(A,sa,adminA,{user:'x'}),/invalid_filter/);await assert.rejects(searchActivity(A,sa,adminA,{route:"'; drop"}),/invalid_filter/);
 assert.deepEqual((await workspaceUsers(A)).map(u=>u.id).sort(),[adminA,cust].sort());
 console.log('Stream listing/control with audit and the scoped, filterable activity log verified');
}finally{await pool.end();}
