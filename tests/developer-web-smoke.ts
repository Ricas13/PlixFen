import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();
const base='http://127.0.0.1:3000',R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const sha=(raw:string)=>createHash('sha256').update(raw).digest('hex');
type W={raw:string;csrf:string;th:string};
const mkSession=async(org:string,seller:string,user:string):Promise<W>=>{const raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[sha(raw),csrf,org,seller,user]);return {raw,csrf,th:sha(raw)};};
const raw_=(m:string,path:string,w:W|null,fields:Record<string,string>={},hdr:Record<string,string>={},csrf=true)=>fetch(base+path,{method:m,redirect:'manual',headers:{...(w?{Cookie:'plixfen_session='+w.raw}:{}),...(m==='POST'?{'Content-Type':'application/x-www-form-urlencoded',Origin:base}:{}),...hdr},body:m==='POST'?new URLSearchParams({...(w&&csrf?{csrf:w.csrf}:{}),...fields}):undefined});



const A=await mkTenant(q),B=await mkTenant(q);
const api=(path:string,tok?:string,method='GET')=>fetch(base+path,{method,redirect:'manual',headers:tok?{Authorization:'Bearer '+tok}:{}});
try{
 const admin=await mkSession(A.org,A.seller,A.admin),cust=await mkSession(A.org,A.seller,A.cuser);
 assert.equal((await raw_('POST','/developers/token/create',admin,{name:'No step-up'})).status,200,'needs the password again first');assert.equal((await q('SELECT count(*)::int n FROM api_tokens WHERE organisation_id=$1',[A.org])).rows[0].n,0,'and nothing was created');
 await q('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[admin.th]);
 assert.equal((await raw_('GET','/developers',admin)).status,200);assert.equal((await raw_('GET','/developers',cust)).status,403,'customers cannot open it');
 for(const p of ['/developers/token/create','/developers/webhook/add','/developers/webhook/remove'])assert.equal((await raw_('POST',p,cust,{name:'x',url:'https://x.example.com/'})).status,403,'customers cannot post '+p);
 // create a token through the page: shown once, works as a Bearer token
 const r=await raw_('POST','/developers/token/create',admin,{name:'Reporting'});assert.equal(r.status,200);const raw=/pfx_[A-Za-z0-9_-]{32}/.exec(await r.text())?.[0];assert.ok(raw,'the token is shown once');
 assert.ok(!(await (await raw_('GET','/developers',admin)).text()).includes(raw!),'and never again');
 let x=await api('/api/v1/me',raw);assert.equal(x.status,200);assert.equal((await x.json()).scope,'read');assert.equal(x.headers.get('cache-control'),'no-store');
 x=await api('/api/v1/customers',raw);assert.equal(x.status,200);const list=(await x.json()).data as {id:string;email:string}[];assert.ok(list.some(c=>c.id===A.customer));
 const bTok=await (async()=>{const {createToken}=await import('../packages/db/developer.ts');return createToken(B.actor,'b');})();
 const bList=(await (await api('/api/v1/customers',bTok)).json()).data as {id:string}[];assert.ok(!bList.some(c=>c.id===A.customer)&&bList.some(c=>c.id===B.customer),'each token sees only its own seller');
 assert.equal((await api('/api/v1/payments',raw)).status,200);assert.equal((await api('/api/v1/customers?limit=1',raw).then(r=>r.json())).data.length,1);
 // refusals: no token, wrong token, a session cookie is not a token, other methods, unknown paths
 for(const t of [undefined,'pfx_'+'a'.repeat(32),'nonsense','Bearer'])assert.equal((await api('/api/v1/customers',t)).status,401);
 assert.equal((await fetch(base+'/api/v1/customers',{headers:{Cookie:'plixfen_session='+admin.raw}})).status,401,'a browser session does not work on the API');
 assert.notEqual((await api('/api/v1/customers',raw,'POST')).status,200,'read only: no writes');assert.equal((await api('/api/v1/secrets',raw)).status,404);
 // revoking stops it at once
 const id=(await q('SELECT id FROM api_tokens WHERE organisation_id=$1',[A.org])).rows[0].id;assert.equal((await raw_('POST','/developers/token/revoke',admin,{id})).status,303);assert.equal((await api('/api/v1/me',raw)).status,401);
 console.log('Developer web checks: token flow, API scoping and refusals');
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 for(const t of [A,B])for(const tb of ['api_tokens','web_sessions','audit_events'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[t.org]);
 await A.cleanup();await B.cleanup();await pool.end();
}
