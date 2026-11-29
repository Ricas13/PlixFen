import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {addDomain,listDomains,removeDomain,verifyDomain,recheckDomains,activeDomainFor,clearDomainCache} from '../packages/db/custom-domains.ts';
import type {Resolver} from '../packages/domain/custom-domains.ts';
process.env.CUSTOM_DOMAIN_TARGET='domains.plix.test';process.env.PUBLIC_ORIGIN='https://plix.example.org';
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),adminA=R(),adminB=R(),cust=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const act=(o:string,s:string,u:string)=>({organisationId:o,sellerId:s,userId:u});
let tokens:Record<string,string>={},ok=true;
const resolver:Resolver={resolveTxt:async(n)=>{const h=n.replace('_plixfen-challenge.','');if(!ok||!tokens[h])throw Error('ENODATA');return [[tokens[h]!]];},resolveCname:async()=>ok?['domains.plix.test']:[],resolve4:async()=>[],resolve6:async()=>[]};
const host=(p:string)=>p+'-'+R().slice(0,8)+'.example.com';
try{
 for(const [o,s,u] of [[A,sa,adminA],[B,sb,adminB]] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Dom '+o.slice(0,4)]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[o,s,u]);}
 await q('INSERT INTO users(id,email) VALUES($1,$2)',[cust,cust+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[A,sa,cust]);
 const h1=host('shop'),h2=host('b');
 await addDomain(act(A,sa,adminA),h1.toUpperCase());let rows=await listDomains(act(A,sa,adminA));assert.equal(rows.length,1);assert.equal(rows[0].hostname,h1);assert.equal(rows[0].state,'pending');tokens[h1]=rows[0].token;
 await assert.rejects(addDomain(act(B,sb,adminB),h1),/domain_taken/,'a hostname belongs to one seller');await assert.rejects(addDomain(act(A,sa,cust),host('x')),/forbidden/);
 await assert.rejects(addDomain(act(A,sa,adminA),'plix.example.org'),/domain_reserved/);await assert.rejects(addDomain(act(A,sa,adminA),'not a domain'),/invalid_domain/);
 assert.equal(await activeDomainFor(h1),null,'pending domains are not served');
 // Verification activates; other tenants cannot verify or remove it.
 await assert.rejects(verifyDomain(act(B,sb,adminB),rows[0].id,resolver),/domain_not_found/);await assert.rejects(removeDomain(act(B,sb,adminB),rows[0].id),/domain_not_found/);
 ok=false;let res=await verifyDomain(act(A,sa,adminA),rows[0].id,resolver);assert.equal(res.txt&&res.routed,false);assert.equal((await listDomains(act(A,sa,adminA)))[0].state,'pending');
 ok=true;clearDomainCache();res=await verifyDomain(act(A,sa,adminA),rows[0].id,resolver);assert.equal(res.txt&&res.routed,true);assert.deepEqual(await activeDomainFor(h1),{organisationId:A,sellerId:sa});
 // Active domains survive two failed checks and stop on the third; recovery reactivates.
 ok=false;for(let i=0;i<2;i++){await q("UPDATE custom_domains SET checked_at=now()-interval '1 hour' WHERE hostname=$1",[h1]);await recheckDomains(resolver);}
 clearDomainCache();assert.ok(await activeDomainFor(h1),'still live after 2 failures');
 await q("UPDATE custom_domains SET checked_at=now()-interval '1 hour' WHERE hostname=$1",[h1]);await recheckDomains(resolver);clearDomainCache();assert.equal(await activeDomainFor(h1),null,'stopped after 3');assert.equal((await listDomains(act(A,sa,adminA)))[0].state,'failed');
 ok=true;await q("UPDATE custom_domains SET checked_at=now()-interval '1 hour' WHERE hostname=$1",[h1]);await recheckDomains(resolver);clearDomainCache();assert.ok(await activeDomainFor(h1),'recovers');
 // Pending domains activate by themselves once DNS propagates.
 await addDomain(act(A,sa,adminA),h2);const r2=(await listDomains(act(A,sa,adminA))).find(r=>r.hostname===h2)!;tokens[h2]=r2.token;await recheckDomains(resolver);clearDomainCache();assert.ok(await activeDomainFor(h2));
 // Limit and removal.
 await addDomain(act(A,sa,adminA),host('c'));await assert.rejects(addDomain(act(A,sa,adminA),host('d')),/domain_limit/);
 await removeDomain(act(A,sa,adminA),rows[0].id);clearDomainCache();assert.equal(await activeDomainFor(h1),null);
 const audit=(await q("SELECT action FROM audit_events WHERE organisation_id=$1 AND action LIKE 'domain.%'",[A])).rows.map(r=>r.action);for(const a of ['domain.added','domain.activated','domain.failed','domain.removed'])assert.ok(audit.includes(a),a);
 console.log('Custom domain ownership, activation, failure/recovery, limits, uniqueness and tenant isolation verified');
}finally{await pool.end();}
