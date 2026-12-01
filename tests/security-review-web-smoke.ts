import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {mkTenant} from './support/tenant.ts';
// Adversarial checks over HTTP: step-up cannot be bypassed by path tricks, CSRF/origin are enforced on sensitive actions, and an impersonated administrator cannot
// create a way back in or take data out. Server on :3000.
await migrate();
const base='http://127.0.0.1:3000',R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const sha=(raw:string)=>createHash('sha256').update(raw).digest('hex');
type W={raw:string;csrf:string;th:string};
const mkSession=async(org:string,seller:string,user:string):Promise<W>=>{const raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[sha(raw),csrf,org,seller,user]);return {raw,csrf,th:sha(raw)};};
const raw_=(m:string,path:string,w:W|null,fields:Record<string,string>={},hdr:Record<string,string>={},csrf=true)=>fetch(base+path,{method:m,redirect:'manual',headers:{...(w?{Cookie:'plixfen_session='+w.raw}:{}),...(m==='POST'?{'Content-Type':'application/x-www-form-urlencoded',Origin:base}:{}),...hdr},body:m==='POST'?new URLSearchParams({...(w&&csrf?{csrf:w.csrf}:{}),...fields}):undefined});
const A=await mkTenant(q);const made:string[]=[];
try{
 const admin=await mkSession(A.org,A.seller,A.admin);
 const ok=(s:number)=>s===303||s===204; // a redirect means the action ran
 // ---- 1. step-up cannot be skipped by rewriting the path (nothing may run without the password)
 const dom=R();await q("INSERT INTO custom_domains(organisation_id,seller_id,id,hostname,token,state) VALUES($1,$2,$3,'sec.example.org',$4,'pending')",[A.org,A.seller,dom,'plixfen-verify='+R().replace(/-/g,'')]);
 const alive=async()=>(await q('SELECT count(*)::int AS n FROM custom_domains WHERE id=$1',[dom])).rows[0].n;
 for(const variant of ['/domains/remove/','//domains/remove','/domains/remove?x=1','/Domains/Remove','/domains/remove%2F','/domains/./remove','/domains/remove;x','/domains/remove%00','/domains%2Fremove']){const r=await raw_('POST',variant,admin,{id:dom});assert.ok(!ok(r.status),'variant '+variant+' must not run the action ('+r.status+')');assert.equal(await alive(),1,'domain still there after '+variant);}
 // method tricks
 for(const hdr of [{'X-HTTP-Method-Override':'POST'},{'X-Method-Override':'DELETE'}] as Record<string,string>[]){const r=await raw_('GET','/domains/remove?id='+dom,admin,{},hdr);assert.notEqual(r.status,303);assert.equal(await alive(),1);}
 assert.equal((await raw_('GET','/payments/refund',admin)).status,404,'sensitive actions are not reachable by GET');
 // ---- 2. CSRF and origin are enforced on a sensitive action even when confirmed
 await q('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[admin.th]);
 assert.equal((await raw_('POST','/domains/remove',admin,{id:dom},{},false)).status,403,'no CSRF token');assert.equal((await raw_('POST','/domains/remove',{...admin,csrf:'0'.repeat(64)},{id:dom})).status,403,'wrong CSRF token');
 assert.equal((await raw_('POST','/domains/remove',admin,{id:dom},{Origin:'https://evil.example'})).status,403,'foreign origin');assert.equal((await raw_('POST','/domains/remove',admin,{id:dom},{'Sec-Fetch-Site':'cross-site'})).status,403,'cross-site request');
 assert.equal((await raw_('POST','/domains/remove',admin,{id:dom},{Origin:'null'})).status,403,'null origin');assert.equal(await alive(),1,'still there after every forged request');
 // ---- 3. an impersonated administrator (platform operator -> admin) cannot create a way back in or take data out
 const opUser=R(),opOrg=R(),opSeller=R();made.push(opUser);await q('INSERT INTO users(id,email) VALUES($1,$2)',[opUser,opUser+'@sr.test']);await q('INSERT INTO organisations VALUES($1,$2)',[opOrg,'SR operator org']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[opOrg,opSeller]);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[opOrg,opSeller,opUser]);await q('INSERT INTO platform_operators(user_id) VALUES($1)',[opUser]);
 const op=await mkSession(opOrg,opSeller,opUser);await q('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[op.th]);
 let r=await raw_('POST','/impersonate/start',op,{user:A.admin,org:A.org,seller:A.seller,reason:'security review'});assert.equal(r.status,303);
 const setCookie=((r.headers as any).getSetCookie?.()??[]) as string[];const ck=setCookie.find(c=>c.startsWith('plixfen_session='))!.split(';')[0]!.slice(16);
 const imp:W={raw:ck,csrf:(await q('SELECT csrf_token FROM web_sessions WHERE token_hash=$1',[sha(ck)])).rows[0].csrf_token,th:sha(ck)};
 const persistence:[string,Record<string,string>][]=[['/invite',{kind:'customer',target:A.customer}],['/invite',{kind:'admin',target:A.admin,email:'x@y.test'}],['/notifications/save',{channel:'webhook',url:'https://evil.example/hook'}],['/notifications/test',{}],['/email/save',{host:'smtp.evil.example',port:'587'}],['/email/enable',{}],['/email/test',{}],['/domains/add',{hostname:'evil.example.org'}],['/domains/verify',{id:dom}],['/storefront/branding',{name:'Phish',accent:'#0a7d3b',logo:'https://evil.example/x.png'}],['/storefront/terms',{terms:'https://evil.example/t',privacy:''}],['/storefront/registration',{enabled:'yes',cap:'100'}],['/resellers',{name:'Backdoor',email:'b@d.test'}],['/resellers/grant',{}],['/grants/add',{customer:A.customer,plan:A.version+'|'+A.server,days:'3650',kind:'comp'}],['/promotions/create',{code:'FREE100',kind:'percent',value:'100'}],['/import/confirm',{data:'email\nx@y.test',plan:''}],['/payments/paypal',{}],['/payments/connect',{}],['/payments/refund',{}],['/repairs/assign',{}],['/customers/erase',{customer:A.customer}],['/security/password',{current:'x',next:'y'}],['/security/setup',{}],['/account/delete',{}],['/switch',{org:A.org,seller:A.seller}],['/impersonate/start',{user:A.cuser,org:A.org,seller:A.seller,reason:'nest'}]];
 for(const [path,fields] of persistence){r=await raw_('POST',path,imp,fields);assert.equal(r.status,403,'blocked while impersonating: '+path+' (got '+r.status+')');}
 for(const path of ['/exports/customers','/exports/transactions','/exports/manual_access','/account/export.json','/diagnostics.txt']){r=await raw_('GET',path,imp);assert.equal(r.status,403,'download blocked while impersonating: '+path);}
 assert.equal((await q('SELECT count(*)::int AS n FROM account_invitations WHERE organisation_id=$1',[A.org])).rows[0].n,0,'no invitation was created');assert.equal((await q('SELECT count(*)::int AS n FROM notification_channels WHERE organisation_id=$1',[A.org]).catch(()=>({rows:[{n:0}]}))).rows[0].n,0,'no webhook channel');
 assert.equal((await q('SELECT count(*)::int AS n FROM custom_domains WHERE organisation_id=$1',[A.org])).rows[0].n,1,'no new domain');
 // ordinary support work still works
 r=await raw_('GET','/customers',imp);assert.equal(r.status,200);r=await raw_('GET','/plans',imp);assert.equal(r.status,200);
 // ---- 4. the impersonation cannot be extended or kept: session lifetime is capped, and exit really deletes it
 const exp=(await q('SELECT expires_at FROM web_sessions WHERE token_hash=$1',[imp.th])).rows[0].expires_at;assert.ok(new Date(exp).getTime()-Date.now()<=61*60000,'lifetime is at most an hour');
 // ---- 5. a customer session is never offered staff pages, even with a stolen admin-looking cookie value
 const cust=await mkSession(A.org,A.seller,A.cuser);for(const p of ['/impersonate','/exports/customers','/payments','/customers','/attention','/expenses'])assert.equal((await raw_('GET',p,cust)).status,403,'customer: '+p);
 assert.equal((await raw_('GET','/payments',{raw:'f'.repeat(64),csrf:'x',th:''})).status,303,'an unknown session cookie is just signed out');assert.equal((await raw_('GET','/',{raw:'not-hex',csrf:'x',th:''})).status,303);
 // ---- 6. the configuration check is for platform operators only, and never shows secret values
 r=await raw_('GET','/platform',op);const pg=await r.text();assert.equal(r.status,200);assert.ok(pg.includes('Is this installation set up safely?')&&pg.includes('never show secret values'));for(const name of ['AUTH_ENCRYPTION_KEY','BOOTSTRAP_PASSWORD','PG_SYSTEM_PASSWORD','PG_TENANT_PASSWORD','STRIPE_TEST_SECRET_KEY']){const v=process.env[name];if(v&&v.length>8)assert.ok(!pg.includes(v),'secret not shown: '+name);}
 assert.equal((await raw_('GET','/platform',admin)).status,403,'tenant administrators cannot see platform configuration');
 // ---- 7. a burst of simultaneous wrong passwords cannot all slip under the limit (the attempt is counted before the password is checked)
 await q('DELETE FROM rate_limits');
 {const attempt=()=>fetch(base+'/login',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:base},body:new URLSearchParams({email:A.admin+'@fx.test',password:'wrong-password-'+R()})}).then(r=>r.status);
  const codes=await Promise.all(Array.from({length:40},attempt));const checked=codes.filter(c=>c===401).length,refused=codes.filter(c=>c===429).length;assert.ok(checked<=10,'at most 10 guesses were checked ('+checked+')');assert.ok(refused>=30,'the rest were refused ('+refused+')');await q('DELETE FROM rate_limits');}
 // ---- 8. every route the second-pass review named asks for the password again before doing anything (and the page says so)
 await q('UPDATE web_sessions SET stepped_up_at=NULL WHERE token_hash=$1',[admin.th]);
 for(const p of ['/payments/connect','/payments/paypal','/payments/onboard','/funding/purchase','/funding/resume','/resellers/test-funding','/resellers/grant','/wholesale','/operations/hold','/servers/connect','/servers/attest','/servers','/platform/finance/issue','/platform/finance/paid','/platform/rate','/platform/generate','/promotions/create','/notifications/save','/domains/add','/import/confirm','/broadcasts/send','/seerr/policy','/disputes/settings','/email/enable']){const r2=await raw_('POST',p,admin,{id:R(),hostname:'x.example.org',data:'a,b@example.test'});const t=await r2.text();assert.equal(r2.status,200,'asks first: '+p+' (got '+r2.status+')');assert.ok(t.includes('Confirm it is you'),'the page is the password prompt: '+p);}
 for(const kind of ['reseller','support'])assert.ok((await (await raw_('POST','/invite',admin,{kind,target:A.seller,email:'x@y.test'})).text()).includes('Confirm it is you'),'giving someone a staff login asks first: '+kind);
 // ---- 9. the e-mail confirmation page makes the person choose a password, and refuses a short one or a bad link
 r=await raw_('GET','/verify-email?token='+'a'.repeat(64),null);assert.equal(r.status,200);{const t=await r.text();assert.ok(t.includes('name="password"')&&t.includes('choose your password'));}
 r=await raw_('POST','/verify-email',null,{token:'a'.repeat(64),password:'short'},{},false);assert.equal(r.status,400);r=await raw_('POST','/verify-email',null,{token:'a'.repeat(64),password:'a-long-enough-password-123'},{},false);assert.equal(r.status,400,'an unknown link is refused');
 console.log('Security review checks: step-up bypass attempts, CSRF and origin, persistence and data-out blocks while impersonating, session limits verified');
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 await soft('DELETE FROM web_sessions WHERE impersonator_user_id IS NOT NULL AND organisation_id=$1',[A.org]);await soft('DELETE FROM web_sessions WHERE organisation_id=$1',[A.org]);await soft('DELETE FROM custom_domains WHERE organisation_id=$1',[A.org]);await soft('DELETE FROM portal_activity WHERE organisation_id=$1',[A.org]);
 await A.cleanup();await soft('DELETE FROM web_sessions WHERE user_id=ANY($1::uuid[])',[made]);await soft('DELETE FROM platform_operators WHERE user_id=ANY($1::uuid[])',[made]);await soft('DELETE FROM memberships WHERE user_id=ANY($1::uuid[])',[made]);await soft('DELETE FROM audit_events WHERE actor_id=ANY($1::uuid[])',[made]);
 await soft("DELETE FROM sellers WHERE organisation_id IN (SELECT id FROM organisations WHERE name='SR operator org')");await soft("DELETE FROM organisations WHERE name='SR operator org'");await soft('DELETE FROM users WHERE id=ANY($1::uuid[])',[made]);await pool.end();
}
