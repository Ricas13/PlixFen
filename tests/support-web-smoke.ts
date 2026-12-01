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

import {issueInvite,redeemInvite} from '../packages/db/invitations.ts';
const A=await mkTenant(q);
try{
 // an admin invites support staff; support staff cannot invite anyone, and a customer cannot invite them
 await assert.rejects(issueInvite({...A.actor,userId:A.cuser},'support',A.seller,'s@sup.test'),/invalid_invite/);
 const raw=await issueInvite(A.actor,'support',A.seller,'helper@sup.test');await redeemInvite(raw,'correct horse battery staple');
 const sup=(await q("SELECT id FROM users WHERE email='helper@sup.test'")).rows[0].id;
 assert.equal((await q('SELECT role FROM memberships WHERE organisation_id=$1 AND user_id=$2',[A.org,sup])).rows[0].role,'support');
 for(const role of ['customer','reseller','support'])await assert.rejects(issueInvite({...A.actor,userId:sup},role,A.seller,'z@sup.test'),/invalid_invite/,'support cannot invite '+role);
 const w=await mkSession(A.org,A.seller,sup);
 // lookup pages work
 for(const p of ['/','/customers','/payments','/attention','/customers/why?customer='+A.customer]){const r=await raw_('GET',p,w);assert.equal(r.status,200,'support may open '+p+' (got '+r.status+') '+(r.status!==200?(await r.text()).slice(0,200):''));}
 // everything else is refused, whatever it is (default-deny)
 for(const p of ['/inbox','/getting-started','/streams','/plans','/servers','/libraries','/operations','/promotions','/trials','/exports/customers','/exports/transactions','/impersonate','/platform','/resellers','/wholesale','/expenses','/storefront','/domains','/email','/notifications','/growth','/refund-cases','/reconciliation','/broadcasts','/developers','/account/export.json','/something-new']){const r=await raw_('GET',p,w);assert.equal(r.status,403,'support may not open '+p+' (got '+r.status+')');}
 const before=(await q('SELECT (SELECT count(*) FROM account_invitations WHERE organisation_id=$1)::int AS i,(SELECT count(*) FROM seller_tax_rates WHERE organisation_id=$1)::int AS t,(SELECT count(*) FROM manual_grants WHERE organisation_id=$1)::int AS g,(SELECT count(*) FROM custom_domains WHERE organisation_id=$1)::int AS d',[A.org])).rows[0];
 const posts:[string,Record<string,string>][]=[['/invite',{kind:'customer',target:A.customer}],['/invite',{kind:'support',target:A.seller,email:'x@y.test'}],['/grants/add',{customer:A.customer}],['/payments/refund',{}],['/payments/connect',{}],['/import/confirm',{}],['/domains/add',{hostname:'x.example.org'}],['/customers/erase',{customer:A.customer}],['/storefront/terms',{terms:'https://x.test/t'}],['/storefront/tax',{rate:'20'}],['/plans/create',{}],['/promotions/create',{}],['/impersonate/start',{user:A.cuser}],['/email/save',{}],['/notifications/save',{}],['/repairs/assign',{}],['/disputes/settings',{}],['/expenses/add',{}],['/settings/currency',{currency:'USD'}],['/broadcasts/send',{segment:'all',subject:'x',body:'y'}],['/templates/save',{name:'t',subject:'s',body:'b'}],['/developers/token/create',{name:'x'}],['/developers/webhook/add',{url:'https://x.example.com/h'}],['/some/new/action',{}]];
 for(const [p,f] of posts){const r=await raw_('POST',p,w,f);assert.equal(r.status,403,'support may not post '+p+' (got '+r.status+')');}
 const after=(await q('SELECT (SELECT count(*) FROM account_invitations WHERE organisation_id=$1)::int AS i,(SELECT count(*) FROM seller_tax_rates WHERE organisation_id=$1)::int AS t,(SELECT count(*) FROM manual_grants WHERE organisation_id=$1)::int AS g,(SELECT count(*) FROM custom_domains WHERE organisation_id=$1)::int AS d',[A.org])).rows[0];
 assert.deepEqual(after,before,'nothing changed');
 assert.equal((await raw_('POST','/logout',w)).status,303,'support can sign out');
 // the administrator sees and can remove their support staff; removal ends the sessions immediately
 const adm=await mkSession(A.org,A.seller,A.admin);const w2=await mkSession(A.org,A.seller,sup);
 let pg=await (await raw_('GET','/customers',adm)).text();assert.ok(pg.includes('Support staff')&&pg.includes('helper@sup.test'));
 assert.equal((await raw_('POST','/support/remove',adm,{user:sup})).status,303);
 assert.equal((await q("SELECT count(*)::int n FROM memberships WHERE organisation_id=$1 AND role='support'",[A.org])).rows[0].n,0);assert.equal((await q('SELECT count(*)::int n FROM web_sessions WHERE user_id=$1',[sup])).rows[0].n,0);
 assert.equal((await raw_('GET','/customers',w2)).status,303,'a removed helper is signed out');
 console.log('Support role checks: lookup pages open, every other page and action refused, cannot invite, cannot be impersonated');
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 await soft('DELETE FROM web_sessions WHERE organisation_id=$1',[A.org]);await soft('DELETE FROM account_invitations WHERE organisation_id=$1',[A.org]);await soft('DELETE FROM audit_events WHERE organisation_id=$1',[A.org]);await soft('DELETE FROM memberships WHERE organisation_id=$1 AND role=$2',[A.org,'support']);
 await A.cleanup();await soft("DELETE FROM users WHERE email='helper@sup.test'");await pool.end();
}
