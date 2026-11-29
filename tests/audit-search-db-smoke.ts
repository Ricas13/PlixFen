import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {searchTenantAudit,searchPlatformAudit} from '../packages/db/audit-search.ts';
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),adminA=R(),adminB=R(),op=R(),custA=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
try{
 for(const [o,s,u,n] of [[A,sa,adminA,'A'],[B,sb,adminB,'B']] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Audit '+n]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[o,s,u]);}
 await q('INSERT INTO users(id,email) VALUES($1,$2),($3,$4)',[op,op+'@example.test',custA,custA+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[A,sa,custA]);await q('INSERT INTO platform_operators(user_id) VALUES($1)',[op]);
 const ev=(o:string,action:string,actor:string|null,meta:object,at:string)=>q('INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata,created_at) VALUES($1,$2,$3,$4,$5,$6)',[o,R(),actor,action,JSON.stringify(meta),at]);
 await ev(A,'plan.published',adminA,{n:1},'2026-01-01T10:00:00Z');await ev(A,'mfa.enabled',adminA,{},'2026-01-02T10:00:00Z');await ev(A,'platform.invoice_issued',null,{number:'X'},'2026-01-03T10:00:00Z');await ev(B,'plan.published',adminB,{secret:'B-only'},'2026-01-04T10:00:00Z');
 const mine=await searchTenantAudit(A,sa,adminA,{});assert.ok(mine.every(r=>r.organisation_id===A));assert.equal(mine.length,3);assert.ok(!JSON.stringify(mine).includes('B-only'));
 assert.deepEqual((await searchTenantAudit(A,sa,adminA,{action:'plan.'})).map(r=>r.action),['plan.published']);
 assert.deepEqual((await searchTenantAudit(A,sa,adminA,{securityOnly:true})).map(r=>r.action).sort(),['mfa.enabled','platform.invoice_issued']);
 assert.equal((await searchTenantAudit(A,sa,adminA,{from:'2026-01-02T00:00:00Z',to:'2026-01-03T00:00:00Z'})).length,1);assert.equal((await searchTenantAudit(A,sa,adminA,{actor:adminA})).length,2);
 // Tenant filters cannot widen scope, and wildcards in the action filter are inert.
 assert.ok((await searchTenantAudit(A,sa,adminA,{organisationId:B})).every(r=>r.organisation_id===A));assert.equal((await searchTenantAudit(A,sa,adminA,{action:'%'.replace('%','a')+'_'})).length,0);
 await assert.rejects(searchTenantAudit(A,sa,adminA,{action:"x' OR 1=1 --"}),/invalid_filter/);await assert.rejects(searchTenantAudit(A,sa,adminA,{actor:'nope'}),/invalid_filter/);await assert.rejects(searchTenantAudit(A,sa,adminA,{from:'garbage'}),/invalid_filter/);
 await assert.rejects(searchTenantAudit(A,sa,custA,{}),/forbidden/);await assert.rejects(searchTenantAudit(B,sb,adminA,{}),/forbidden/);
 // Operators see across tenants and can narrow to one.
 const all=await searchPlatformAudit(op,{from:'2026-01-01T00:00:00Z',to:'2026-01-05T00:00:00Z'});assert.ok(all.some(r=>r.organisation_id===A)&&all.some(r=>r.organisation_id===B));assert.ok((await searchPlatformAudit(op,{organisationId:B})).every(r=>r.organisation_id===B));
 await assert.rejects(searchPlatformAudit(adminA,{}),/forbidden/);
 console.log('Audit search scoping, filtering, injection resistance and authorisation verified');
}finally{await pool.end();}
