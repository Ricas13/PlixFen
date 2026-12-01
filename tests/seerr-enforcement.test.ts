import test from 'node:test';
import assert from 'node:assert/strict';
import {enforceSeerrUser,importJellyfinUser,PERMISSION_NONE,PERMISSION_REQUEST} from '../packages/domain/seerr.ts';
const cfg={url:'https://seerr.example.test',apiKey:'key',allowedOrigins:['https://seerr.example.test']};
const none={movieLimit:null,movieDays:null,tvLimit:null,tvDays:null};
// Stateful mock modelled on the official Seerr OpenAPI (permissions and settings/main endpoints).
function seerr(initial:{permissions:number;main?:Record<string,unknown>}){
 const st={permissions:initial.permissions,main:{email:'u@example.test',username:'plixfen_x',movieQuotaLimit:null,movieQuotaDays:null,tvQuotaLimit:null,tvQuotaDays:null,...(initial.main??{})},posts:[] as string[],lie:false,imported:[] as string[]};
 const f:typeof fetch=async(input,init)=>{const u=new URL(String(input));assert.equal(u.origin,'https://seerr.example.test');assert.equal(new Headers(init?.headers).get('X-Api-Key'),'key');assert.equal(init?.redirect,'error');const m=init?.method??'GET',p=u.pathname;
  if(p==='/api/v1/user/7/settings/permissions'){if(m==='POST'){const b=JSON.parse(String(init!.body));st.posts.push('perm:'+b.permissions);if(!st.lie)st.permissions=b.permissions;return Response.json({permissions:st.permissions});}return Response.json({permissions:st.permissions});}
  if(p==='/api/v1/user/7/settings/main'){if(m==='POST'){const b=JSON.parse(String(init!.body));st.posts.push('main');Object.assign(st.main,b);return Response.json(st.main);}return Response.json(st.main);}
  if(p==='/api/v1/user/import-from-jellyfin'){const b=JSON.parse(String(init!.body));st.imported.push(...b.jellyfinUserIds);return Response.json([{id:9,jellyfinUserId:b.jellyfinUserIds[0],permissions:2146}],{status:201});}
  return new Response('nope',{status:404});};
 return {st,f};
}
test('suspension sets NONE and restoration sets REQUEST, verified by readback',async()=>{
 const {st,f}=seerr({permissions:PERMISSION_REQUEST});
 assert.deepEqual(await enforceSeerrUser(cfg,7,PERMISSION_NONE,none,f),{state:'applied',permissions:0});assert.equal(st.permissions,0);
 assert.deepEqual(await enforceSeerrUser(cfg,7,PERMISSION_NONE,none,f),{state:'in_sync',permissions:0});assert.deepEqual(st.posts,['perm:0'],'no write when already in sync');
 assert.equal((await enforceSeerrUser(cfg,7,PERMISSION_REQUEST,none,f)).state,'applied');assert.equal(st.permissions,32);
});
test('accounts with administrative permissions are never modified',async()=>{
 for(const p of [2,4,8,16,2+32,16+32]){const {st,f}=seerr({permissions:p});assert.deepEqual(await enforceSeerrUser(cfg,7,PERMISSION_REQUEST,none,f),{state:'protected',permissions:p});assert.equal(st.posts.length,0);assert.equal(st.permissions,p);}
});
test('a freshly imported account has Seerr default (even administrative) permissions removed',async()=>{
 const {st,f}=seerr({permissions:2146});assert.equal((await enforceSeerrUser(cfg,7,PERMISSION_REQUEST,none,f,{freshlyImported:true})).state,'applied');assert.equal(st.permissions,32);
});
test('only 0 or REQUEST may ever be written, and ids are validated',async()=>{
 const {f}=seerr({permissions:0});for(const bad of [2,30,34,64,255,-1,1.5])await assert.rejects(enforceSeerrUser(cfg,7,bad,none,f),/invalid_seerr_enforcement/);
 await assert.rejects(enforceSeerrUser(cfg,1,32,none,f),/invalid_seerr_enforcement/);await assert.rejects(enforceSeerrUser(cfg,0,32,none,f),/invalid_seerr_enforcement/);
});
test('an unverified write fails closed',async()=>{const {st,f}=seerr({permissions:0});st.lie=true;await assert.rejects(enforceSeerrUser(cfg,7,32,none,f),/seerr_enforcement_unverified/);});
test('quotas are merged into the existing settings and verified; suspended users get no quota writes',async()=>{
 const {st,f}=seerr({permissions:0});const q={movieLimit:5,movieDays:7,tvLimit:3,tvDays:30};
 await enforceSeerrUser(cfg,7,PERMISSION_REQUEST,q,f);assert.deepEqual([st.main.movieQuotaLimit,st.main.movieQuotaDays,st.main.tvQuotaLimit,st.main.tvQuotaDays],[5,7,3,30]);assert.equal(st.main.email,'u@example.test','unrelated settings preserved');
 st.posts.length=0;assert.equal((await enforceSeerrUser(cfg,7,PERMISSION_REQUEST,q,f)).state,'in_sync');assert.equal(st.posts.length,0);
 const s2=seerr({permissions:32});await enforceSeerrUser(cfg,7,PERMISSION_NONE,q,s2.f);assert.ok(!s2.st.posts.includes('main'));
});
test('import verifies the returned identity',async()=>{
 const {st,f}=seerr({permissions:0});const id='a'.repeat(32);assert.equal(await importJellyfinUser(cfg,id,f),9);assert.deepEqual(st.imported,[id]);
 await assert.rejects(importJellyfinUser(cfg,'not-an-id',f),/invalid_seerr_identity/);
 await assert.rejects(importJellyfinUser(cfg,id,async()=>Response.json([{id:9,jellyfinUserId:'b'.repeat(32)}],{status:201})),/seerr_import_unverified/);
 await assert.rejects(importJellyfinUser(cfg,id,async()=>Response.json([],{status:201})),/seerr_import_unverified/);
});
test('quota is read from the documented endpoint and validated',async()=>{
 const {readSeerrQuota,parseQuota}=await import('../packages/domain/seerr.ts');
 let url='';const f=(async(u:string)=>{url=String(u);return new Response(JSON.stringify({movie:{days:7,limit:10,used:6,remaining:4,restricted:false},tv:{days:14,limit:-5,used:'x',remaining:null,restricted:true}}),{status:200});}) as unknown as typeof fetch;
 const q=await readSeerrQuota({url:'https://seerr.example.test',apiKey:'k',allowedOrigins:['https://seerr.example.test']},7,f);
 assert.match(url,/\/api\/v1\/user\/7\/quota$/);assert.deepEqual(q.movie,{days:7,limit:10,used:6,remaining:4,restricted:false});assert.deepEqual(q.tv,{days:14,limit:0,used:0,remaining:0,restricted:true},'invalid numbers are clamped');
 assert.throws(()=>parseQuota(null),/seerr_unavailable/);assert.throws(()=>parseQuota({movie:{}}),/seerr_unavailable/);
 await assert.rejects(readSeerrQuota({url:'https://seerr.example.test',apiKey:'k',allowedOrigins:['https://seerr.example.test']},1,f),/invalid_seerr_identity/);
});
