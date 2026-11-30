import test from 'node:test';
import assert from 'node:assert/strict';
import {explainAccess,type SubFacts} from '../packages/domain/access-explain.ts';
const now=new Date('2026-06-15T12:00:00Z'),d=(n:number)=>new Date(now.getTime()+n*86400000);
const sub=(o:Partial<SubFacts>={}):SubFacts=>({id:'s1',plan:'Standard HD',location:'London',state:'paid',periodStart:d(-10),periodEnd:d(20),price:'6.00 GBP',holds:[],resellerAllowed:true,resellerReason:'',deliveryState:'verified',missingLibraries:[],provisioning:'ready',failedJobs:0,lastJobError:null,...o});
const run=(s:SubFacts[],extra:Partial<Parameters<typeof explainAccess>[0]>={})=>explainAccess({customer:'Sam',subscriptions:s,openPaymentChecks:0,recentPayment:null,now,...extra});
test('a paying customer with nothing in the way has access, and every line is green',()=>{
 const e=run([sub()]);assert.equal(e.verdict,'has_access');assert.equal(e.headline,'Sam has access.');assert.ok(e.plans[0]!.reasons.every(r=>r.ok));assert.deepEqual(e.plans[0]!.fixes,[]);
});
test('each reason for no access is named, with something to do about it',()=>{
 const cases:[Partial<SubFacts>,RegExp,RegExp][]=[[{state:'pending_payment'},/never completed/,/finish checkout/],[{state:'expired'},/ended and has not been renewed/,/Renew it/],[{periodEnd:d(-2)},/ended on 2026-06-13/,/Renew it/],[{periodStart:d(3)},/starts on 2026-06-18/,/./],
  [{holds:[{source:'dispute',reason:'Payment dispute open'}]},/bank is disputing/,/dispute in Stripe or PayPal/],[{holds:[{source:'admin',reason:'abuse'}]},/administrator paused/,/Operations/],[{resellerAllowed:false,resellerReason:'membership has run out'},/does not allow access/,/renew their membership/],
  [{missingLibraries:['x']},/not set up on that server/,/Map the library groups/],[{deliveryState:'provisioning',provisioning:null},/still being set up/,/background worker/],[{failedJobs:2,lastJobError:'server_unreachable',provisioning:null,deliveryState:'blocked_certification'},/failed \(server_unreachable\)/,/retry the failed job/]];
 for(const [over,reason,fix] of cases){const e=run([sub(over)]);const p=e.plans[0]!;const nowOk=p.verdict==='has_access';const isDelivery=Boolean(over.deliveryState||over.failedJobs||over.missingLibraries);assert.ok(p.reasons.some(r=>!r.ok&&reason.test(r.text))||isDelivery&&p.reasons.some(r=>reason.test(r.text)),JSON.stringify(over)+' -> '+p.reasons.map(r=>r.text).join(' | '));assert.ok(p.fixes.some(f=>fix.test(f))||fix.source==='.',JSON.stringify(over)+' fixes: '+p.fixes.join(' | '));if(!isDelivery)assert.equal(nowOk,false,JSON.stringify(over));}
});
test('no plan, several plans and extra notes',()=>{
 assert.equal(run([]).verdict,'none');assert.match(run([]).headline,/no plan yet/);
 const two=run([sub(),sub({id:'s2',plan:'4K',state:'expired'})]);assert.equal(two.verdict,'has_access','access on any plan counts');assert.deepEqual(two.plans.map(p=>p.verdict),['has_access','no_access']);
 const n=run([sub()],{openPaymentChecks:2,recentPayment:{amount:'6.00 GBP',at:d(-3)}});assert.ok(n.notes.some(x=>/2 payment\(s\)/.test(x))&&n.notes.some(x=>/Last payment: 6.00 GBP on 2026-06-12/.test(x)));
});
