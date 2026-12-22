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


import {unsubscribeToken} from '../packages/domain/broadcast.ts';
const A=await mkTenant(q);
try{
 const admin=await mkSession(A.org,A.seller,A.admin),cust=await mkSession(A.org,A.seller,A.cuser);
 // the page explains what is missing until the seller has their own mail server
 let r=await raw_('GET','/broadcasts',admin);assert.equal(r.status,200);assert.ok((await r.text()).includes('Set up your own email server first'));
 assert.equal((await raw_('GET','/broadcasts',cust)).status,403,'customers cannot open it');
 for(const [p,f] of [['/broadcasts/send',{segment:'all',subject:'x',body:'y'}],['/templates/save',{name:'t',subject:'s',body:'b'}]] as [string,Record<string,string>][]){assert.equal((await raw_('POST',p,cust,f)).status,403,'customers cannot post '+p);}
 r=await raw_('POST','/broadcasts/send',admin,{segment:'all',subject:'Hi',body:'Hello'});assert.equal(r.status,200,'sending to many people asks for the password again');await q('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[admin.th]);
 r=await raw_('POST','/broadcasts/send',admin,{segment:'all',subject:'Hi',body:'Hello'});assert.equal(r.status,400,'sending without own email is refused with a message');assert.ok((await r.text()).includes('own email server'));
 assert.equal((await raw_('POST','/templates/save',admin,{name:'Welcome',subject:'Hi {{name}}',body:'Hello'})).status,303);
 // the public opt-out works without signing in, needs a valid signed link, and only affects that address at that seller
 const tok=unsubscribeToken(process.env.AUTH_ENCRYPTION_KEY??'',A.org,A.seller,'someone@c.test');
 r=await raw_('GET','/unsubscribe?t='+tok,null);assert.equal(r.status,200);assert.ok((await r.text()).includes('Stop these emails'));
 assert.equal((await q('SELECT count(*)::int n FROM email_optouts WHERE organisation_id=$1',[A.org])).rows[0].n,0,'opening the link alone changes nothing');
 r=await raw_('POST','/unsubscribe',null,{t:tok},{},false);assert.equal(r.status,200);assert.equal((await q('SELECT email FROM email_optouts WHERE organisation_id=$1',[A.org])).rows[0].email,'someone@c.test');
 // Mail apps' own "Unsubscribe" button: the mail provider posts to the link itself, from no page of ours.
 const one=unsubscribeToken(process.env.AUTH_ENCRYPTION_KEY??'',A.org,A.seller,'oneclick@c.test');r=await fetch(base+'/unsubscribe?t='+one,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'List-Unsubscribe=One-Click'});assert.equal(r.status,200);assert.equal((await q("SELECT 1 FROM email_optouts WHERE organisation_id=$1 AND email='oneclick@c.test'",[A.org])).rowCount,1);
 r=await raw_('POST','/unsubscribe',null,{t:tok.replace(/.$/,c=>c==='0'?'1':'0')},{},false);assert.equal(r.status,400,'a changed link is refused');
 assert.equal((await q('SELECT count(*)::int n FROM email_optouts WHERE organisation_id=$1',[A.org])).rows[0].n,2);
 console.log('Broadcast web checks: page gating, template save, public opt-out');
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 for(const tb of ['email_templates','email_optouts','broadcasts','web_sessions','audit_events'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[A.org]);
 await A.cleanup();await pool.end();
}
