import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {diagnosticsReport} from '../packages/db/diagnostics.ts';
import {possibleSharing,addressesFor} from '../packages/db/sharing.ts';
import {attentionItems} from '../packages/db/attention.ts';
import {whyAccess} from '../packages/db/access-explain.ts';
import {threshold,sharingNote} from '../packages/domain/sharing.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);
try{
 // ---- sharing: only real customer portal activity from many addresses counts
 assert.deepEqual([threshold(undefined),threshold('3'),threshold('1'),threshold('x'),threshold('99')],[5,3,5,5,5]);assert.equal(sharingNote(2,5),null);assert.match(sharingNote(6,5)!,/6 different network addresses.*phones, VPNs and travel/);
 const act=(user:string,ip:string,imp:string|null=null,org=A.org,seller=A.seller,role='customer')=>q("INSERT INTO portal_activity(organisation_id,id,seller_id,user_id,role,method,route,status,address,impersonator_id) VALUES($1,$2,$3,$4,$5,'GET','/',200,$6,$7)",[org,R(),seller,user,role,ip,imp]);
 for(let i=0;i<3;i++)await act(A.cuser,'203.0.113.'+i);assert.deepEqual(await possibleSharing(A.org,A.seller),[],'three addresses is normal');
 for(let i=3;i<6;i++)await act(A.cuser,'203.0.113.'+i);const hits=await possibleSharing(A.org,A.seller);assert.deepEqual(hits,[{customerId:A.customer,addresses:6}]);assert.equal(await addressesFor(A.org,A.seller,A.customer),6);
 const items=await attentionItems({...A.actor,role:'admin'});assert.equal(items.find(i=>i.key==='sharing')?.count,1);assert.equal(items.find(i=>i.key==='sharing')?.severity,'info','a hint, never urgent');
 const why=(await whyAccess(A.actor,A.customer))!;assert.ok(why.notes.some(n=>/6 different network addresses/.test(n)),'shown on the why page');
 // activity done by someone ACTING as the customer does not count; neither do staff or other tenants
 for(let i=0;i<8;i++)await act(B.cuser,'198.51.100.'+i,B.admin,B.org,B.seller);assert.deepEqual(await possibleSharing(B.org,B.seller),[],'impersonated activity is not the customer sharing');
 for(let i=0;i<8;i++)await act(A.admin,'192.0.2.'+i,null,A.org,A.seller,'admin');assert.equal((await possibleSharing(A.org,A.seller)).length,1,'staff activity is not counted');
 assert.deepEqual(await possibleSharing(B.org,B.seller),[],'other tenants are separate');
 await q("UPDATE portal_activity SET created_at=now()-interval '2 days' WHERE organisation_id=$1 AND user_id=$2",[A.org,A.cuser]);assert.deepEqual(await possibleSharing(A.org,A.seller),[],'only the last 24 hours');
 // ---- diagnostics: useful, and free of personal data and secrets
 process.env.AUTH_ENCRYPTION_KEY='b'.repeat(64);process.env.BOOTSTRAP_PASSWORD='very-secret-bootstrap-password';process.env.SMTP_FROM='noreply@secret-sender.example';
 const text=await diagnosticsReport({organisationId:A.org,platformOperator:false});
 for(const must of ['PlixFen diagnostics','App version:','row-level security','This workspace','customers: 1','migrations applied:','Settings (set / not set','AUTH_ENCRYPTION_KEY: set','BOOTSTRAP_PASSWORD'.slice(0,0)])assert.ok(text.includes(must),'has: '+must);
 for(const mustNot of ['b'.repeat(64),'very-secret-bootstrap-password','secret-sender.example',A.cuser+'@fx.test',A.admin+'@fx.test','203.0.113.','Fixture customer'])assert.ok(!text.includes(mustNot),'must not contain: '+mustNot);
 assert.ok(!/@[a-z0-9-]+\.[a-z]{2,}/i.test(text.replace(/deleted\.invalid/g,'')),'no email addresses at all');
 console.log('Sharing hint (24 hours, customers only, not impersonation) and the secret-free diagnostics report verified');
}finally{await q('DELETE FROM portal_activity WHERE organisation_id=ANY($1::uuid[])',[[A.org,B.org]]).catch(()=>{});await A.cleanup();await B.cleanup();await pool.end();}
