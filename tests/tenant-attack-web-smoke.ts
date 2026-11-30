import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
// Attempts to cross tenant, role and CSRF boundaries over HTTP with real sessions. Server on :3000.
// Sessions here start already confirmed for step-up (re-entering the password), which is tested in fusion-web-smoke.ts, so these checks reach the actions themselves.
await migrate();
const base='http://127.0.0.1:3000',R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const mk=async(org:string,seller:string,role:string)=>{const u=R(),raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@example.test']);await q('INSERT INTO memberships VALUES($1,$2,$3,$4)',[org,seller,u,role]);await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[createHash('sha256').update(raw).digest('hex'),csrf,org,seller,u]);await q('UPDATE web_sessions SET stepped_up_at=now() WHERE user_id=$1',[u]);return {u,cookie:'plixfen_session='+raw,csrf};};
const call=(m:string,path:string,who:{cookie:string;csrf:string}|null,fields:Record<string,string>={},opts:{origin?:string|null;csrf?:boolean}={})=>fetch(base+path,{method:m,redirect:'manual',headers:{...(who?{Cookie:who.cookie}:{}),...(m==='POST'?{'Content-Type':'application/x-www-form-urlencoded',...(opts.origin===null?{}:{Origin:opts.origin??base})}:{})},body:m==='POST'?new URLSearchParams({...(who&&opts.csrf!==false?{csrf:who.csrf}:{}),...fields}):undefined});
const A=R(),B=R(),sa=R(),sb=R(),rsA=R(),caseB=R();
try{
 for(const [o,s,n] of [[A,sa,'A'],[B,sb,'B']] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Attack '+n]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);}
 await q("INSERT INTO sellers VALUES($1,$2,'reseller')",[A,rsA]);await q("INSERT INTO reseller_agreements(organisation_id,seller_id,mode,status) VALUES($1,$2,'credits','active')",[A,rsA]);
 const adminA=await mk(A,sa,'admin'),adminB=await mk(B,sb,'admin'),custA=await mk(A,sa,'customer'),resA=await mk(A,rsA,'reseller');
 await q("INSERT INTO wholesale_refund_cases(organisation_id,seller_id,id,purchase_id,kind,purchased_units,price_minor,refunded_minor,entitlement_units,state) VALUES($1,$2,$3,$4,'credits',100,1000,500,50,'open')",[B,sb,caseB,R()]);
 await q("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,kind,message,event_key) VALUES($1,$2,$3,'staff','low_credit','B only secret message','k')",[B,sb,R()]);
 const status=async(p:Promise<Response>)=>(await p).status;
 // Cross-tenant object access: tenant A admin cannot resolve or see tenant B's records.
 assert.equal(await status(call('POST','/refund-cases/resolve',adminA,{case:caseB,resolution:'write_off'})),400);
 assert.equal((await q('SELECT state,written_off_units FROM wholesale_refund_cases WHERE id=$1',[caseB])).rows[0].state,'open','B case untouched');
 assert.ok(!(await (await call('GET','/inbox',adminA)).text()).includes('B only secret message'),'inbox never leaks other tenants');
 assert.equal(await status(call('GET','/billing/invoice/'+R(),adminA)),404);
 assert.equal(await status(call('POST','/reconciliation/ack',adminA,{finding:R()})),303,'unknown finding is a no-op redirect');
 // Customer and reseller cannot reach administrator functions.
 for(const p of ['/audit','/platform/audit','/refund-cases','/reconciliation','/servers','/payments','/platform/finance','/platform','/trials','/resellers'])assert.equal(await status(call('GET',p,custA)),403,'customer GET '+p);
 for(const [p,f] of [['/refund-cases/policy',{credits:'manual',membership:'manual'}],['/refund-cases/resolve',{case:caseB,resolution:'write_off'}],['/storefront/branding',{name:'x',accent:'#0a7d3b',logo:''}],['/storefront/registration',{enabled:'yes',cap:'5'}],['/platform/finance/tax',{legal:'x'}],['/platform/finance/suspend',{tenant:B,suspend:'yes'}]] as const)assert.equal(await status(call('POST',p,custA,f as any)),403,'customer POST '+p);
 for(const [p,f] of [['/refund-cases/policy',{credits:'manual',membership:'manual'}],['/refund-cases/resolve',{case:caseB,resolution:'write_off'}],['/platform/finance/suspend',{tenant:B,suspend:'yes'}],['/resellers/funding-offer',{target:rsA,kind:'credits',amount:'1',price:'1',currency:'GBP'}]] as const)assert.equal(await status(call('POST',p,resA,f as any)),403,'reseller POST '+p);
 assert.equal((await q('SELECT billing_suspended_at FROM organisations WHERE id=$1',[B])).rows[0].billing_suspended_at,null,'no cross-tenant suspension');
 // Platform operator pages require operator status even for administrators.
 assert.equal(await status(call('GET','/platform/finance',adminA)),403);assert.equal(await status(call('GET','/platform/audit',adminA)),403);
 // Audit search never shows another tenant's entries, even when asked to.
 await q("INSERT INTO audit_events(organisation_id,id,action,metadata) VALUES($1,$2,'probe.b_only','{\"marker\":\"B-AUDIT-SECRET\"}')",[B,R()]);const auditText=await (await call('GET','/audit?action=probe',adminA)).text();assert.ok(!auditText.includes('B-AUDIT-SECRET'));assert.equal(await status(call('GET','/audit?actor=not-a-uuid',adminA)),400);
assert.equal(await status(call('POST','/platform/finance/issue',adminA,{statement:R()})),403);
 // Tenant identity switching only between own memberships.
 assert.equal(await status(call('POST','/switch',custA,{org:B,seller:sb})),403);
 assert.equal((await q('SELECT organisation_id FROM web_sessions WHERE user_id=$1',[custA.u])).rows[0].organisation_id,A);
 // Live stream control and the activity log are administrator-only and workspace-scoped.
 for(const who of [custA,resA]){for(const pth of ['/streams','/activity'])assert.equal(await status(call('GET',pth,who)),403,pth+' is administrator-only');assert.equal(await status(call('POST','/streams/action',who,{server:R(),session:'x',action:'stop'})),403);}
 assert.equal(await status(call('POST','/streams/action',adminA,{server:R(),session:'x',action:'stop'})),404,'unknown server');assert.equal(await status(call('POST','/streams/action',adminA,{server:R(),session:'x',action:'explode'})),400);assert.equal(await status(call('GET','/activity?user=not-a-uuid',adminA)),400);
 await q("INSERT INTO portal_activity(organisation_id,id,seller_id,user_id,role,method,route,status) VALUES($1,$2,$3,$4,'admin','GET','/b-only-route',200)",[B,R(),sb,adminB.u]);assert.ok(!(await (await call('GET','/activity',adminA)).text()).includes('b-only-route'),'activity never shows another tenant');
 // Growth page is for staff only and validates its time frame.
 assert.equal(await status(call('GET','/growth',custA)),403);assert.equal(await status(call('GET','/growth?range=constructor',adminA)),400);assert.equal(await status(call('GET','/growth?range=12m',adminA)),200);assert.equal(await status(call('GET','/growth?range=12m',resA)),200);
 // Currency preference: staff only, ambiguity is resolved by the person, never guessed.
 assert.equal(await status(call('POST','/settings/currency',custA,{currency:'EUR'})),403);
 {const amb=await call('POST','/settings/currency',adminA,{currency:'$'});assert.equal(amb.status,200);const t=await amb.text();assert.ok(/USD/.test(t)&&/AUD/.test(t));assert.equal((await q('SELECT count(*)::int n FROM seller_preferences WHERE organisation_id=$1',[A])).rows[0].n,0,'nothing saved for an ambiguous symbol');
  assert.equal(await status(call('POST','/settings/currency',adminA,{currency:'JPY'})),400);assert.equal(await status(call('POST','/settings/currency',adminA,{currency:'£'})),303);assert.equal((await q('SELECT currency FROM seller_preferences WHERE organisation_id=$1',[A])).rows[0].currency,'GBP');assert.equal((await q('SELECT count(*)::int n FROM seller_preferences WHERE organisation_id=$1',[B])).rows[0].n,0);}
 // Seller email settings: staff only; customers never reach them.
 for(const pth of ['/email'])assert.equal(await status(call('GET',pth,custA)),403);for(const pth of ['/email/save','/email/test','/email/enable','/email/remove'])assert.equal(await status(call('POST',pth,custA,{host:'smtp.example.com',port:'587'})),403);
 assert.equal(await status(call('GET','/email',adminA)),200);assert.equal(await status(call('GET','/email',resA)),200);assert.equal(await status(call('POST','/email/test',null)),303,'signed-out requests are sent to sign in');
 assert.equal((await q('SELECT count(*)::int n FROM seller_smtp WHERE organisation_id=$1 OR organisation_id=$2',[A,B])).rows[0].n,0,'nothing was stored by the attempts above');
 assert.equal(await status(call('POST','/platform/alerts/ack',adminA,{key:'x'})),403,'only platform operators acknowledge platform alerts');assert.equal(await status(call('POST','/platform/alerts/ack',custA,{key:'x'})),403);
 // Exports: staff only, own seller only, correct download headers, bad ranges and unknown datasets refused.
 for(const pth of ['/exports','/exports/customers','/exports/transactions'])assert.equal(await status(call('GET',pth,custA)),403,pth+' is not for customers');
 assert.equal(await status(call('GET','/exports',adminA)),200);
 {const r=await call('GET','/exports/customers?format=csv',adminA);assert.equal(r.status,200);assert.match(r.headers.get('content-type')??'',/text\/csv/);assert.match(r.headers.get('content-disposition')??'',/attachment; filename="plixfen-customers-/);const body=await r.text();assert.ok(body.includes('customer_id,email'),'CSV has a header');assert.ok(!body.includes('B-AUDIT-SECRET'));
  const j=await call('GET','/exports/subscriptions?format=json',adminA);assert.match(j.headers.get('content-type')??'',/application\/json/);JSON.parse(await j.text());}
 assert.equal(await status(call('GET','/exports/customers?from=2026-13-40',adminA)),303,'invalid range is rejected');assert.equal(await status(call('GET','/exports/passwords',adminA)),404);assert.equal(await status(call('GET','/exports/audit',resA)),404,'resellers cannot export the audit log');assert.equal(await status(call('GET','/exports/activity',resA)),404);assert.equal(await status(call('GET','/exports/customers',resA)),200);
 assert.equal(await status(call('GET','/account/export.json',adminA)),403,'only customers download their own data this way');assert.equal(await status(call('GET','/exports/customers',null)),303);
 // Malformed input is a 400, never an outage (503): bad ids, NUL bytes, absurd numbers, oversized and over-long field sets.
 for(const [pth,f] of [['/plans/publish',{plan:'not-a-uuid'}],['/plans/archive',{plan:'../../x'}],['/servers/refresh',{server:"'; --"}],['/libraries/map',{server:'x',group:'y',external:'z'}],['/operations/migrate',{subscription:'bad',destination:'bad'}],['/plans',{name:'a\u0000b',provider:'jellyfin',currency:'GBP',price:'600',duration:'30',streams:'1',billing:'one_time'}],['/customers',{name:'x\u0000',email:'a@b.test'}]] as const)assert.equal(await status(call('POST',pth,adminA,f as Record<string,string>)),400,pth+' malformed input is a 400');
 assert.equal(await status(call('POST','/plans/publish',resA,{plan:'not-a-uuid'})),400);
 // A price below what processors accept is refused with a clear message (not a plan nobody can buy); free (0) is allowed.
 {const cheapSrv=R();await q("INSERT INTO media_servers(organisation_id,id,provider,location) VALUES($1,$2,'jellyfin','Cheap')",[A,cheapSrv]);const base={name:'Cheap',provider:'jellyfin',currency:'CZK',duration:'30',streams:'1',billing:'one_time',server:cheapSrv};const r=await call('POST','/plans',adminA,{...base,price:'500'});assert.equal(r.status,400);assert.match(await r.text(),/below what payment processors accept for CZK \(minimum 15\.00\)/);}
 // Onboarding endpoints only act on the caller's own tour and validate step ids.
 assert.equal(await status(call('POST','/onboarding/skip',custA,{step:'server'})),400,'customers cannot touch administrator steps');assert.equal(await status(call('POST','/onboarding/done',adminA,{step:'server'})),400,'detectable steps cannot be faked');assert.equal(await status(call('POST','/onboarding/skip',adminA,{step:'plan'},{csrf:false})),403);assert.equal(await status(call('POST','/onboarding/skip',null,{step:'plan'})),303,'anonymous requests are sent to sign in');
 assert.equal((await q("SELECT count(*)::int AS n FROM onboarding_state WHERE organisation_id=$1",[B])).rows[0].n,0,'no cross-tenant onboarding writes');
 // CSRF and origin checks.
 assert.equal(await status(call('POST','/storefront/branding',adminA,{name:'x',accent:'#0a7d3b',logo:''},{csrf:false})),403);
 assert.equal(await status(call('POST','/storefront/branding',adminA,{name:'x',accent:'#0a7d3b',logo:''},{origin:'https://evil.example'})),403);
 assert.equal(await status(call('POST','/storefront/branding',adminA,{name:'x',accent:'#0a7d3b',logo:''},{origin:null})),403);
 // Unauthenticated and forged sessions.
 assert.equal(await status(call('GET','/refund-cases',null)),303);assert.equal(await status(call('GET','/refund-cases',{cookie:'plixfen_session='+'a'.repeat(64),csrf:''})),303);assert.equal(await status(call('GET','/metrics',adminA)),404);
 // Joining a storefront that has registration disabled is refused.
 assert.equal(await status(call('POST','/join',custA,{seller:sb})),400);
 console.log('Cross-tenant, role, CSRF and session attack attempts all blocked');
}finally{await pool.end();}
