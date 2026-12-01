import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {hashPassword} from '../packages/domain/passwords.ts';
// Step-up re-authentication, search, needs-attention and expenses over HTTP with real sessions. Server on :3000.
await migrate();
const base='http://127.0.0.1:3000',R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const made:string[]=[];const pw='correct horse battery staple';const pwHash=await hashPassword(pw);
const mk=async(org:string,seller:string,role:string)=>{const u=R(),raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');made.push(u);await q('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',[u,u+'@example.test',pwHash]);await q('INSERT INTO memberships VALUES($1,$2,$3,$4)',[org,seller,u,role]);const th=createHash('sha256').update(raw).digest('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[th,csrf,org,seller,u]);return {u,th,cookie:'plixfen_session='+raw,csrf};};
type W={cookie:string;csrf:string};
const call=(m:string,path:string,who:W|null,fields:Record<string,string>={})=>fetch(base+path,{method:m,redirect:'manual',headers:{...(who?{Cookie:who.cookie}:{}),...(m==='POST'?{'Content-Type':'application/x-www-form-urlencoded',Origin:base}:{})},body:m==='POST'?new URLSearchParams({...(who?{csrf:who.csrf}:{}),...fields}):undefined});
const A=R(),B=R(),sa=R(),sb=R();
try{
 for(const [o,s,n] of [[A,sa,'A'],[B,sb,'B']] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Fusion '+n]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);}
 const adminA=await mk(A,sa,'admin'),custA=await mk(A,sa,'customer'),adminB=await mk(B,sb,'admin');
 // ---- step-up: a sensitive POST without confirmation shows the confirmation page, does not run, and keeps the form fields
 const dom=R();await q("INSERT INTO custom_domains(organisation_id,seller_id,id,hostname,token,state) VALUES($1,$2,$3,'keep.example.org',$4,'pending')",[A,sa,dom,'plixfen-verify='+R().replace(/-/g,'')]);
 let r=await call('POST','/domains/remove',adminA,{id:dom});let t=await r.text();assert.equal(r.status,200);assert.ok(t.includes('name="confirm_password"')&&t.includes(dom),'asks for the password and keeps the id');
 assert.equal((await q('SELECT count(*)::int AS n FROM custom_domains WHERE id=$1',[dom])).rows[0].n,1,'not executed before confirmation');
 r=await call('POST','/domains/remove',adminA,{id:dom,confirm_password:'wrong password at all'});t=await r.text();assert.equal(r.status,401);assert.ok(t.includes('did not match'));assert.equal((await q('SELECT count(*)::int AS n FROM custom_domains WHERE id=$1',[dom])).rows[0].n,1);
 // another user's confirmation (or a stolen CSRF-less post) never counts
 assert.equal((await call('POST','/domains/remove',null,{id:dom,confirm_password:pw})).status,303,'signed-out goes to login');assert.equal((await q('SELECT count(*)::int AS n FROM custom_domains WHERE id=$1',[dom])).rows[0].n,1);
 r=await call('POST','/domains/remove',adminA,{id:dom,confirm_password:pw});assert.equal(r.status,303,'correct password runs the action');assert.equal((await q('SELECT count(*)::int AS n FROM custom_domains WHERE id=$1',[dom])).rows[0].n,0);
 // confirmation lasts: the next sensitive action in the window needs nothing more; it expires after the window
 const dom2=R();await q("INSERT INTO custom_domains(organisation_id,seller_id,id,hostname,token,state) VALUES($1,$2,$3,'keep2.example.org',$4,'pending')",[A,sa,dom2,'plixfen-verify='+R().replace(/-/g,'')]);
 assert.equal((await call('POST','/domains/remove',adminA,{id:dom2})).status,303,'within the window no second prompt');
 await q("UPDATE web_sessions SET stepped_up_at=now()-interval '11 minutes' WHERE token_hash=$1",[adminA.th]);assert.equal((await call('POST','/domains/remove',adminA,{id:R()})).status,200,'prompt returns after expiry');
 // the confirmation of one session does not unlock another session of the same user
 const second=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[createHash('sha256').update(second).digest('hex'),'c'.repeat(64),A,sa,adminA.u]);
 await q("UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1",[adminA.th]);assert.equal((await call('POST','/domains/remove',{cookie:'plixfen_session='+second,csrf:'c'.repeat(64)},{id:R()})).status,200,'per-session');
 // wrong guesses are throttled across attempts
 await q('DELETE FROM rate_limits WHERE key=$1',['stepup:'+adminB.u]);for(let i=0;i<5;i++)await call('POST','/domains/remove',adminB,{id:R(),confirm_password:'nope nope nope nope'});
 r=await call('POST','/domains/remove',adminB,{id:R(),confirm_password:pw});assert.equal(r.status,401);assert.ok((await r.text()).includes('Too many wrong attempts'));await q('DELETE FROM rate_limits WHERE key=$1',['stepup:'+adminB.u]);
 // hostile carried field names/values are escaped on the confirmation page
 t=await (await call('POST','/domains/remove',adminB,{id:'"><script>alert(1)</script>','x"y':'<b>'})).text();assert.ok(!t.includes('<script>alert(1)</script>')&&!t.includes('<b>'),'carried fields are escaped');
 // customers never get the prompt (they cannot reach these actions at all)
 assert.equal((await call('POST','/domains/remove',custA,{id:dom})).status,403);
 // ---- search, attention, expenses: staff only; own tenant only
 for(const p of ['/search?q=abc','/attention','/expenses'])assert.equal((await call('GET',p,custA)).status,403,p+' is staff-only');
 assert.equal((await call('GET','/attention',null)).status,303);
 await q("INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,'zelda@a.test','Zelda A')",[A,sa,R()]);await q("INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,'zelda@b.test','Zelda B')",[B,sb,R()]);
 t=await (await call('GET','/search?q=zelda',adminA)).text();assert.ok(t.includes('zelda@a.test')&&!t.includes('zelda@b.test'));
 t=await (await call('GET','/search?q='+encodeURIComponent('<script>alert(1)</script>'),adminA)).text();assert.ok(!t.includes('<script>alert(1)</script>'),'query is escaped');
 assert.equal((await call('GET','/search?q=%00%00',adminA)).status,200);assert.equal((await call('GET','/search?q='+'a'.repeat(5000),adminA)).status,200);
 await q("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload,state,attempts) VALUES($1,$2,$3,$4,'create_account','{}','failed',3)",[A,sa,R(),'k'+R()]);
 t=await (await call('GET','/attention',adminA)).text();assert.ok(t.includes('1 account setup failed'));assert.ok(!(await (await call('GET','/attention',adminB)).text()).includes('account setup failed'));
 t=await (await call('GET','/',adminA)).text();assert.ok(t.includes('needs your attention')||t.includes('need your attention'),'overview shows the strip');
 assert.equal((await call('POST','/expenses/add',adminA,{date:new Date().toISOString().slice(0,10),category:'servers',description:'<img src=x onerror=alert(1)>',amount:'25.00',currency:'GBP'})).status,303);
 t=await (await call('GET','/expenses',adminA)).text();assert.ok(t.includes('25.00')&&!t.includes('<img src=x'),'expense shown, note escaped');assert.ok(!(await (await call('GET','/expenses',adminB)).text()).includes('25.00'),'tenant isolated');
 for(const bad of [{amount:'-5'},{amount:'abc'},{date:'2020-02-31'},{category:'x'}]){const rr=await call('POST','/expenses/add',adminA,{date:new Date().toISOString().slice(0,10),category:'other',description:'',amount:'5',currency:'GBP',...bad});assert.ok([303,400].includes(rr.status),'bad expense input is handled: '+JSON.stringify(bad));}
 assert.equal((await q('SELECT count(*)::int AS n FROM expenses WHERE organisation_id=$1',[A])).rows[0].n,1,'only the valid expense was saved');
 const eid=(await q('SELECT id FROM expenses WHERE organisation_id=$1',[A])).rows[0].id;await q('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[adminB.th]);assert.equal((await call('POST','/expenses/void',adminB,{id:eid})).status,404,'another tenant cannot void it');
 assert.equal((await call('GET','/expenses?range=bogus',adminA)).status,400);
 // voiding asks for step-up (money records)
 await q('UPDATE web_sessions SET stepped_up_at=NULL WHERE token_hash=$1',[adminA.th]);assert.equal((await call('POST','/expenses/void',adminA,{id:eid})).status,200,'void needs confirmation');assert.equal((await q('SELECT voided_at FROM expenses WHERE id=$1',[eid])).rows[0].voided_at,null);
 assert.equal((await call('POST','/expenses/void',adminA,{id:eid,confirm_password:pw})).status,303);assert.ok((await q('SELECT voided_at FROM expenses WHERE id=$1',[eid])).rows[0].voided_at);
 console.log('Step-up, search, attention queue and expenses web checks passed');
}finally{
 // Cleanup is best effort: on the hardened stack the audit trail is append-only, so rows that point at it cannot be removed (permission denied / still referenced).
 const soft=async(sql:string,a:unknown[])=>{try{await q(sql,a);}catch(e){const c=(e as {code?:string}).code;if(c!=='42501'&&c!=='23503')throw e;}};
 for(const o of [A,B]){for(const t of ['platform_usage_daily','inbox_notifications','expenses','custom_domains','provider_jobs','customer_accounts','web_sessions','memberships','audit_events','portal_activity','sellers'])await soft('DELETE FROM '+t+' WHERE organisation_id=$1',[o]);await soft('DELETE FROM organisations WHERE id=$1',[o]);}
 await soft('DELETE FROM audit_events WHERE actor_id=ANY($1::uuid[])',[made]);await soft('DELETE FROM users WHERE id=ANY($1::uuid[])',[made]);await pool.end();
}
