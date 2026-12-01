import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {needsStepUp,stepUpPaths,stepUpExempt,stepUpConditional,INVITE_NEEDS_STEP_UP} from '../packages/domain/step-up.ts';
// Every state-changing route must be deliberately classified: asks for the password again, or is exempt with a stated reason.
const src=readFileSync(new URL('../apps/web/admin.ts',import.meta.url),'utf8');
const start=src.indexOf("if(req.method==='POST'){const f=await body(req,bodyLimit(path))");
const post=src.slice(start,src.indexOf("\n if(req.method==='GET'",start));
const m0=src.indexOf('async function mutate(');const mutate=src.slice(m0,src.indexOf('\nasync function ',m0+10));
const found=[...new Set([...(post+mutate).matchAll(/path===\x27(\/[a-z0-9_\/\-.]*)\x27/g)].map(m=>m[1]!))];
// '/payments' is refused outright in mutate(); '/platform/audit' etc. are GET-only pages named inside shared code
const notRoutes=new Set(['/payments']);
test('every POST route is classified',()=>{
 const asks=new Set(stepUpPaths()),unclassified=found.filter(r=>!notRoutes.has(r)&&!asks.has(r)&&!stepUpConditional.includes(r)&&!Object.hasOwn(stepUpExempt,r));
 assert.deepEqual(unclassified,[],'these routes are neither in the step-up list nor exempt (decide which): '+unclassified.join(' '));
});
test('no route is in both lists, and exemptions have a known reason',()=>{
 const asks=new Set(stepUpPaths());for(const r of Object.keys(stepUpExempt))assert.ok(!asks.has(r),r+' is both step-up and exempt');
 const reasons=new Set(['own-account','customer','reversible','cosmetic','bookkeeping','read-only']);for(const [r,why] of Object.entries(stepUpExempt))assert.ok(reasons.has(why),r+': '+why);
});
test('the lists name only routes that exist',()=>{
 const all=new Set(found);const named=[...stepUpPaths(),...Object.keys(stepUpExempt)];
 const missing=named.filter(r=>!all.has(r)&&!src.includes("'"+r+"'"));assert.deepEqual(missing,[],'stale entries: '+missing.join(' '));
});
test('the routes named in the second-pass review all ask for the password',()=>{
 for(const p of ['/payments/connect','/payments/paypal','/payments/onboard','/payments/onboard-confirm','/funding/purchase','/funding/resume','/funding/cancel-recurring','/resellers/test-funding','/resellers/grant','/resellers','/wholesale','/operations/hold','/servers','/servers/connect','/servers/attest','/platform/finance/issue','/platform/finance/paid','/platform/finance/verify','/platform/rate','/platform/generate','/platform/publish','/platform','/plans/publish','/promotions/create','/notifications/save','/domains/add','/import/confirm','/broadcasts/send','/seerr/policy','/disputes/settings','/trials/configure','/email/enable'])assert.equal(needsStepUp('POST',p,'admin'),true,p);
 for(const p of INVITE_NEEDS_STEP_UP)assert.equal(needsStepUp('POST','/invite','admin',p),true,'invite '+p);assert.equal(needsStepUp('POST','/invite','admin','customer'),false);assert.equal(needsStepUp('POST','/invite','reseller','customer'),false);
 assert.equal(needsStepUp('GET','/operations/hold','admin'),false,'only changes');assert.equal(needsStepUp('POST','/operations/hold','customer'),false);
});
