import assert from 'node:assert/strict';
import {pool,migrate} from '../packages/db/connection.ts';
import {whyAccess} from '../packages/db/access-explain.ts';
import {grantAccess,voidGrant} from '../packages/db/manual-access.ts';
import {resolveDesiredAccess,changeManualHold} from '../packages/db/operations.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();const q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);
const input=(t:typeof A,over:Record<string,string>={})=>({customerId:t.customer,versionId:t.version,serverId:t.server,days:'30',kind:'comp',method:'',amount:'',currency:'',note:'',...over});
try{
 let e=(await whyAccess(A.actor,A.customer))!;assert.equal(e.verdict,'none','no plan yet');
 const g=await grantAccess(A.actor,input(A));await resolveDesiredAccess(A.org,A.seller,g.subscriptionId);
 // The worker and a payment can recalculate the same customer's access at the same moment: every one of them gets the answer.
 for(let i=0;i<5;i++){const all=await Promise.all(Array.from({length:6},()=>resolveDesiredAccess(A.org,A.seller,g.subscriptionId)));assert.ok(all.every(x=>x.policy.enabled));}

 e=(await whyAccess(A.actor,A.customer))!;assert.equal(e.verdict,'has_access');assert.ok(e.plans[0]!.reasons.some(r=>/Active until/.test(r.text)));
 // an admin hold is explained, and lifted
 await changeManualHold({...A.actor},g.subscriptionId,'suspend','chargeback risk');e=(await whyAccess(A.actor,A.customer))!;assert.equal(e.verdict,'no_access');assert.ok(e.plans[0]!.reasons.some(r=>/administrator paused/.test(r.text)&&/chargeback risk/.test(r.text)),'the hold and its reason are shown');assert.ok(e.plans[0]!.fixes.some(f=>/Operations/.test(f)));
 await changeManualHold({...A.actor},g.subscriptionId,'restore','ok');e=(await whyAccess(A.actor,A.customer))!;assert.equal(e.verdict,'has_access');
 // ended
 await voidGrant(A.actor,g.id);e=(await whyAccess(A.actor,A.customer))!;assert.equal(e.verdict,'no_access');assert.ok(e.plans[0]!.reasons.some(r=>!r.ok));
 // a failed set-up job is surfaced
 const g2=await grantAccess(A.actor,input(A,{days:'10'}));await q("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload,state,attempts,last_error) VALUES($1,$2,gen_random_uuid(),'why-fail','sandbox_reconcile',$3,'failed',3,'server_unreachable')",[A.org,A.seller,JSON.stringify({subscriptionId:g2.subscriptionId})]);
 e=(await whyAccess(A.actor,A.customer))!;assert.ok(e.plans[0]!.reasons.some(r=>/failed \(server_unreachable\)/.test(r.text)),'failed set-up shown with the code');assert.ok(e.plans[0]!.fixes.some(f=>/retry the failed job/.test(f)));
 // isolation: another tenant's customer is not found; read-only (nothing written)
 assert.equal(await whyAccess(B.actor,A.customer),null);const before=(await q('SELECT count(*)::int AS n FROM desired_access WHERE organisation_id=$1',[A.org])).rows[0].n;await whyAccess(A.actor,A.customer);assert.equal((await q('SELECT count(*)::int AS n FROM desired_access WHERE organisation_id=$1',[A.org])).rows[0].n,before,'explaining never changes anything');
 console.log('Why-access explanations: active, held, ended, failed set-up, isolation and read-only verified');
}finally{await q('DELETE FROM provider_jobs WHERE operation_key=$1',['why-fail']).catch(()=>{});await A.cleanup();await B.cleanup();await pool.end();}
