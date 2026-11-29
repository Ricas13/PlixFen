import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {onboardingFor,skipStep,markStepDone,dismissTour,restartTour} from '../packages/db/onboarding.ts';
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),admin=R(),admin2=R(),cust=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const S=(org:string,seller:string,user:string,role:string)=>({organisationId:org,sellerId:seller,userId:user,role});
try{
 for(const [o,s,u] of [[A,sa,admin],[B,sb,admin2]] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Onb '+o.slice(0,4)]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[o,s,u]);}
 await q('INSERT INTO users(id,email) VALUES($1,$2)',[cust,cust+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[A,sa,cust]);
 const adminA=S(A,sa,admin,'admin');
 let ob=await onboardingFor(adminA);assert.equal(ob.total,10);assert.equal(ob.doneCount,0);assert.equal(ob.next,'server');assert.equal(ob.dismissed,false);
 // Progress is derived from real data and scoped to the organisation.
 await q("INSERT INTO media_servers(organisation_id,id,provider,location) VALUES($1,$2,'jellyfin','L')",[B,R()]);ob=await onboardingFor(adminA);assert.equal(ob.steps.find(s=>s.id==='server')!.done,false,'another tenant\'s server does not count');
 const srv=R();await q("INSERT INTO media_servers(organisation_id,id,provider,location) VALUES($1,$2,'jellyfin','L')",[A,srv]);ob=await onboardingFor(adminA);assert.equal(ob.steps.find(s=>s.id==='server')!.done,true);assert.equal(ob.next,'connect');assert.equal(ob.steps.find(s=>s.id==='connect')!.done,false);
 await q("UPDATE media_servers SET encrypted_api_key='x' WHERE id=$1",[srv]);assert.equal((await onboardingFor(adminA)).steps.find(s=>s.id==='connect')!.done,true);
 await q('INSERT INTO library_groups VALUES($1,$2,$3)',[A,R(),'Movies']);assert.equal((await onboardingFor(adminA)).steps.find(s=>s.id==='library')!.done,true);
 // Skipping: per user, persisted, validated; skipped never counts as done.
 await skipStep(adminA,'plan');ob=await onboardingFor(adminA);const plan=ob.steps.find(s=>s.id==='plan')!;assert.deepEqual([plan.done,plan.skipped],[false,true]);assert.equal(ob.handled,ob.doneCount+1);
 await assert.rejects(skipStep(adminA,'not_a_step'),/invalid_step/);await assert.rejects(skipStep(adminA,'Bad Step!'),/invalid_step|violates/);
 assert.equal((await onboardingFor(S(B,sb,admin2,'admin'))).steps.find(s=>s.id==='plan')!.skipped,false,'other users and tenants are unaffected');
 assert.equal((await onboardingFor(S(A,sa,admin,'admin'))).steps.find(s=>s.id==='plan')!.skipped,true);
 // Doing a skipped step for real turns it into done.
 await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[A,sa,R()]);const afterPlan=(await onboardingFor(adminA)).steps.find(s=>s.id==='plan')!;assert.deepEqual([afterPlan.done,afterPlan.skipped],[true,false]);
 // Only steps that cannot be detected may be marked done by hand.
 await assert.rejects(markStepDone(adminA,'server'),/invalid_step/);await assert.rejects(markStepDone(adminA,'security'),/invalid_step/);
 const custS=S(A,sa,cust,'customer');assert.equal((await onboardingFor(custS)).steps[0]!.id,'plan');await markStepDone(custS,'access');assert.equal((await onboardingFor(custS)).steps.find(s=>s.id==='access')!.done,true);await assert.rejects(markStepDone(custS,'plan'),/invalid_step/);
 assert.equal((await onboardingFor(custS)).steps.find(s=>s.id==='plan')!.href,'/shop/'+sa,'customer tour links to their own storefront');
 // Dismiss and restart.
 await dismissTour(adminA);assert.equal((await onboardingFor(adminA)).dismissed,true);assert.equal((await onboardingFor(S(B,sb,admin2,'admin'))).dismissed,false);
 await restartTour(adminA);ob=await onboardingFor(adminA);assert.deepEqual([ob.dismissed,ob.steps.some(s=>s.skipped)],[false,false]);assert.equal(ob.steps.find(s=>s.id==='server')!.done,true,'real progress survives a restart');
 console.log('Onboarding progress derivation, scoping, skip/dismiss/restart and manual-step rules verified');
}finally{await pool.end();}
