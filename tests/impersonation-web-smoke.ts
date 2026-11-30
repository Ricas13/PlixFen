import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {mkTenant} from './support/tenant.ts';
// Acting as another user over HTTP: who is offered, the password prompt, the banner, blocked actions, tagging, exit, expiry and cookie tampering. Server on :3000.
await migrate();
const base='http://127.0.0.1:3000',R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const sha=(raw:string)=>createHash('sha256').update(raw).digest('hex');
type W={raw:string;csrf:string;th:string;extra?:string};
const mkSession=async(org:string,seller:string,user:string):Promise<W>=>{const raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[sha(raw),csrf,org,seller,user]);return {raw,csrf,th:sha(raw)};};
const call=(m:string,path:string,w:W|null,fields:Record<string,string>={},extraCookie='')=>fetch(base+path,{method:m,redirect:'manual',headers:{...(w?{Cookie:'plixfen_session='+w.raw+(extraCookie?'; '+extraCookie:'')}:{}),...(m==='POST'?{'Content-Type':'application/x-www-form-urlencoded',Origin:base}:{})},body:m==='POST'?new URLSearchParams({...(w?{csrf:w.csrf}:{}),...fields}):undefined});
const cookiesOf=(r:Response)=>{const h=(r.headers as any).getSetCookie?.()??[];const get=(n:string)=>{const c=h.find((x:string)=>x.startsWith(n+'='));return c?c.split(';')[0]!.slice(n.length+1):undefined;};return {session:get('plixfen_session'),ret:get('plixfen_return'),all:h as string[]};};
const A=await mkTenant(q),B=await mkTenant(q);
const made:string[]=[];
try{
 const mkUser=async(email:string)=>{const id=R();await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,email]);made.push(id);return id;};
 const resSeller=R(),resUser=await mkUser(R()+'@iw.test'),resCust=await mkUser(R()+'@iw.test'),resCustAcct=R();
 await q("INSERT INTO sellers VALUES($1,$2,'reseller')",[A.org,resSeller]);await q("INSERT INTO reseller_profiles(organisation_id,seller_id,name) VALUES($1,$2,'Web Reseller')",[A.org,resSeller]);await q("INSERT INTO reseller_agreements(organisation_id,seller_id,mode,status) VALUES($1,$2,'credits','active')",[A.org,resSeller]);
 await q("INSERT INTO memberships VALUES($1,$2,$3,'reseller')",[A.org,resSeller,resUser]);await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[A.org,resSeller,resCust]);
 const resCustEmail=(await q('SELECT email FROM users WHERE id=$1',[resCust])).rows[0].email;await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[A.org,resSeller,resCustAcct,resCustEmail,'Reseller Customer']);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[A.org,resSeller,resCustAcct,resCust]);
 const admin=await mkSession(A.org,A.seller,A.admin),reseller=await mkSession(A.org,resSeller,resUser),cust=await mkSession(A.org,A.seller,A.cuser);
 const stepUp=(w:W)=>q('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[w.th]);
 // ---- the Act-as page offers the right people
 let page=await (await call('GET','/impersonate',admin)).text();assert.ok(page.includes('Act as someone')&&page.includes('Web Reseller')&&page.includes(A.cuser+'@fx.test'),'admin: reseller and own customer');assert.ok(!page.includes(resCustEmail),"admin: not the reseller's customer");
 page=await (await call('GET','/impersonate',reseller)).text();assert.ok(page.includes(resCustEmail)&&!page.includes(A.cuser+'@fx.test'),'reseller: own customer only');
 assert.equal((await call('GET','/impersonate',cust)).status,403,'customers have no such page');
 // ---- starting needs a reason and the password; forged ids are refused
 const target={user:A.cuser,org:A.org,seller:A.seller};
 let r=await call('POST','/impersonate/start',admin,{...target,reason:'Helping with a login problem'});assert.equal(r.status,200,'password prompt first');assert.ok((await r.text()).includes('confirm_password'));assert.equal((await q('SELECT count(*)::int AS n FROM web_sessions WHERE impersonator_user_id IS NOT NULL')).rows[0].n,0);
 await stepUp(admin);r=await call('POST','/impersonate/start',admin,{...target,reason:''});assert.equal(r.status,400,'a reason is required');
 for(const forged of [{user:resCust,org:A.org,seller:resSeller},{user:B.cuser,org:B.org,seller:B.seller},{user:A.admin,org:A.org,seller:A.seller},{user:A.cuser,org:A.org,seller:resSeller}]){r=await call('POST','/impersonate/start',admin,{...forged,reason:'testing'});assert.equal(r.status,403,'forged target '+JSON.stringify(forged));}
 await stepUp(reseller);assert.equal((await call('POST','/impersonate/start',reseller,{...target,reason:'testing'})).status,403,"a reseller cannot act as the administrator's customer");assert.equal((await call('POST','/impersonate/start',cust,{...target,reason:'testing'})).status,403);
 assert.equal((await call('POST','/impersonate/start',admin,{user:'not-a-uuid',org:A.org,seller:A.seller,reason:'testing'})).status,400,'malformed ids are a plain 400');
 // ---- a good start swaps the cookie and keeps the way back
 await stepUp(admin);r=await call('POST','/impersonate/start',admin,{...target,reason:'Helping with a login problem'});assert.equal(r.status,303);const ck=cookiesOf(r);assert.ok(ck.session&&ck.session!==admin.raw,'new session cookie');assert.equal(ck.ret,admin.raw,'the way back is kept in a second cookie');
 assert.ok(ck.all.every(c=>/HttpOnly/.test(c)&&/SameSite=Strict/.test(c)),'both cookies are HttpOnly and SameSite=Strict');
 const imp:W={raw:ck.session!,csrf:(await q('SELECT csrf_token FROM web_sessions WHERE token_hash=$1',[sha(ck.session!)])).rows[0].csrf_token,th:sha(ck.session!)};
 // ---- while acting: customer view, banner, nothing sensitive
 page=await (await call('GET','/',imp,{},'plixfen_return='+admin.raw)).text();assert.ok(page.includes('acting-bar')&&page.includes('Acting as '+A.cuser+'@fx.test')&&page.includes('Exit and go back'),'banner on every page');assert.ok(!page.includes('Welcome to PlixFen'),"the real owner's tour does not appear");
 for(const p of ['/security/password','/security/setup','/security/disable','/account/delete','/terms/accept','/checkout/test','/credentials/reveal','/recurring/cancel','/onboarding/skip','/impersonate/start','/payments/refund'])assert.equal((await call('POST',p,imp,{step:'x',user:A.cuser,org:A.org,seller:A.seller,reason:'nested try'})).status,403,'blocked while acting: '+p);
 page=await (await call('GET','/security',imp)).text();assert.ok(page.includes('Managed by the account holder')&&!page.includes('confirm_password')&&!page.includes('account/delete')&&!page.includes('export.json'),'security forms and the data download are hidden while acting');assert.equal((await call('GET','/account/export.json',imp)).status,403,"the customer's personal data cannot be downloaded while acting");
 assert.equal((await call('GET','/impersonate',imp)).status,303,'the Act-as page is not available while acting');
 // everything done while acting is tagged with the real person
 await new Promise(r=>setTimeout(r,600));const tagged=(await q("SELECT count(*)::int AS n FROM portal_activity WHERE organisation_id=$1 AND user_id=$2 AND impersonator_id=$3",[A.org,A.cuser,A.admin])).rows[0].n;assert.ok(tagged>=1,'activity is tagged with the impersonator');
 assert.equal((await q("SELECT count(*)::int AS n FROM portal_activity WHERE organisation_id=$1 AND user_id=$2 AND impersonator_id IS NOT NULL AND impersonator_id<>$3",[A.org,A.cuser,A.admin])).rows[0].n,0);
 // ---- exit goes back to the real session; tampered return cookies never do
 const swapped=await mkSession(B.org,B.seller,B.admin);
 r=await call('POST','/impersonate/exit',imp,{},'plixfen_return='+swapped.raw);assert.equal(r.status,303);assert.equal(cookiesOf(r).session??'',  '','a swapped return cookie is not honoured: signed out');assert.match(r.headers.get('location')!,/login/);
 assert.equal((await q('SELECT count(*)::int AS n FROM web_sessions WHERE token_hash=$1',[imp.th])).rows[0].n,0,'the impersonation session is gone');assert.equal((await q('SELECT count(*)::int AS n FROM web_sessions WHERE token_hash=$1',[swapped.th])).rows[0].n,1,"someone else's session was not touched");
 // start again and exit properly
 await stepUp(admin);r=await call('POST','/impersonate/start',admin,{...target,reason:'Second look'});const ck2=cookiesOf(r);const imp2:W={raw:ck2.session!,csrf:(await q('SELECT csrf_token FROM web_sessions WHERE token_hash=$1',[sha(ck2.session!)])).rows[0].csrf_token,th:sha(ck2.session!)};
 r=await call('POST','/impersonate/exit',imp2,{},'plixfen_return='+admin.raw);assert.equal(r.status,303);assert.equal(cookiesOf(r).session,admin.raw,'back to the original session');assert.equal(cookiesOf(r).ret??'','','return cookie cleared');
 page=await (await call('GET','/',admin)).text();assert.ok(!page.includes('acting-bar'),'back as yourself');
 const aud=(await q("SELECT action FROM audit_events WHERE organisation_id=$1 AND action LIKE 'impersonation.%' ORDER BY created_at",[A.org])).rows.map(x=>x.action);assert.deepEqual(aud,['impersonation.started','impersonation.ended','impersonation.started','impersonation.ended'],'every start and end is in the audit log');
 // ---- logout while acting leaves the impersonation, not the real session
 await stepUp(admin);r=await call('POST','/impersonate/start',admin,{...target,reason:'Third look'});const ck3=cookiesOf(r);const imp3:W={raw:ck3.session!,csrf:(await q('SELECT csrf_token FROM web_sessions WHERE token_hash=$1',[sha(ck3.session!)])).rows[0].csrf_token,th:sha(ck3.session!)};
 r=await call('POST','/logout',imp3,{},'plixfen_return='+admin.raw);assert.equal(cookiesOf(r).session,admin.raw,'logout while acting returns to the real session');assert.equal((await q('SELECT count(*)::int AS n FROM web_sessions WHERE token_hash=$1',[admin.th])).rows[0].n,1,'the real session is still alive');
 // ---- it expires by itself
 await stepUp(admin);r=await call('POST','/impersonate/start',admin,{...target,reason:'Fourth look'});const ck4=cookiesOf(r);await q("UPDATE web_sessions SET expires_at=now()-interval '1 minute' WHERE token_hash=$1",[sha(ck4.session!)]);
 assert.equal((await call('GET','/',{raw:ck4.session!,csrf:'x',th:''})).status,303,'after the time limit the session no longer works');
 // ---- ending the real session ends the impersonation too
 await stepUp(admin);r=await call('POST','/impersonate/start',admin,{...target,reason:'Fifth look'});const ck5=cookiesOf(r);await q('DELETE FROM web_sessions WHERE token_hash=$1',[admin.th]);assert.equal((await call('GET','/',{raw:ck5.session!,csrf:'x',th:''})).status,303,'real session ended: impersonation ended');
 // ---- reseller acts as own customer, and sees only that customer's world
 const rs=await mkSession(A.org,resSeller,resUser);await stepUp(rs);r=await call('POST','/impersonate/start',rs,{user:resCust,org:A.org,seller:resSeller,reason:'Checking their access'});assert.equal(r.status,303);const ckR=cookiesOf(r);
 page=await (await call('GET','/',{raw:ckR.session!,csrf:'x',th:''},{})).text();assert.ok(page.includes('acting-bar')&&page.includes('Reseller Customer')||page.includes(resCustEmail),'reseller sees their customer\'s view');
 // ---- platform operator reaches any organisation and the tenant can see it
 const opUser=await mkUser(R()+'@iw.test'),opOrg=R(),opSeller=R();await q('INSERT INTO organisations VALUES($1,$2)',[opOrg,'Operator org']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[opOrg,opSeller]);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[opOrg,opSeller,opUser]);await q('INSERT INTO platform_operators(user_id) VALUES($1)',[opUser]);
 const op=await mkSession(opOrg,opSeller,opUser);await stepUp(op);
 r=await call('POST','/impersonate/start',op,{user:A.admin,org:A.org,seller:A.seller,reason:'Support ticket 42'});assert.equal(r.status,303,'operator can act as any tenant administrator');
 const opImp=cookiesOf(r);page=await (await call('GET','/audit',{raw:(await mkSession(A.org,A.seller,A.admin)).raw,csrf:'x',th:''})).text();assert.ok(page.includes('impersonation.started'),"the tenant's own audit log shows platform staff acting in it");
 await stepUp(op);assert.equal((await call('POST','/impersonate/start',op,{user:opUser,org:opOrg,seller:opSeller,reason:'self'})).status,403,'not as yourself');
 console.log('Impersonation over HTTP: offers, password prompt, banner, blocked actions, tagging, exit, tampering, expiry and operator access verified');
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 await soft('DELETE FROM web_sessions WHERE impersonator_user_id IS NOT NULL AND organisation_id=ANY($1::uuid[])',[[A.org,B.org]]);await soft('DELETE FROM web_sessions WHERE organisation_id=$1',[A.org]);
 for(const t of ['customer_user_links','customer_accounts','reseller_agreements','reseller_profiles'])await soft('DELETE FROM '+t+' WHERE organisation_id=$1 AND seller_id<>$2',[A.org,A.seller]);
 await soft('DELETE FROM portal_activity WHERE organisation_id=$1',[A.org]);await soft('DELETE FROM memberships WHERE organisation_id=$1 AND seller_id<>$2',[A.org,A.seller]);await soft('DELETE FROM sellers WHERE organisation_id=$1 AND id<>$2',[A.org,A.seller]);
 await A.cleanup();await B.cleanup();
 await soft("DELETE FROM web_sessions WHERE user_id=ANY($1::uuid[])",[made]);await soft('DELETE FROM platform_operators WHERE user_id=ANY($1::uuid[])',[made]);await soft('DELETE FROM memberships WHERE user_id=ANY($1::uuid[])',[made]);await soft('DELETE FROM audit_events WHERE actor_id=ANY($1::uuid[])',[made]);
 await soft("DELETE FROM organisations WHERE name='Operator org' AND id NOT IN (SELECT organisation_id FROM memberships)");await soft('DELETE FROM users WHERE id=ANY($1::uuid[])',[made]);
 await pool.end();
}
