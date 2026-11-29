import test from 'node:test';
import assert from 'node:assert/strict';
import {certify,renderReport,refuseLiveKeys} from '../packages/domain/certification.ts';
const ok=(b:unknown,s=200)=>new Response(JSON.stringify(b),{status:s});
test('live credentials are refused outright',()=>{assert.throws(()=>refuseLiveKeys({CERTIFY_STRIPE_TEST_KEY:'sk_live_abc'}),/live_credentials_refused/);assert.throws(()=>refuseLiveKeys({CERTIFY_PAYPAL_URL:'https://api-m.paypal.com'}),/live_credentials_refused/);refuseLiveKeys({CERTIFY_STRIPE_TEST_KEY:'sk_test_abc'});});
test('missing configuration skips instead of failing, and manual steps are always listed',async()=>{const r=await certify('stripe',{},async()=>{throw Error('no network expected');});assert.equal(r.ok,true);assert.ok(r.checks.some(c=>c.status==='skip'));assert.ok(r.checks.some(c=>c.status==='manual'));assert.match(renderReport(r),/does not certify the integration/);});
test('stripe checks run through the real adapter and verify signatures offline',async()=>{
 const calls:string[]=[];const f=(async(u:string)=>{calls.push(String(u));return ok({id:'acct_123',charges_enabled:true});}) as unknown as typeof fetch;
 const r=await certify('stripe',{CERTIFY_STRIPE_TEST_KEY:'sk_test_x',CERTIFY_STRIPE_ACCOUNT:'acct_123',CERTIFY_STRIPE_WEBHOOK_SECRET:'whsec_test_secret'},f);
 assert.deepEqual(r.checks.filter(c=>c.status!=='manual').map(c=>[c.id,c.status]),[['stripe.merchant','pass'],['stripe.checkout','skip'],['stripe.signature','pass']]);assert.equal(calls.length,1);assert.match(calls[0]!,/api\.stripe\.com\/v1\/account/);});
test('failures are reported without leaking secrets and fail the run',async()=>{const f=(async()=>new Response('nope',{status:401})) as unknown as typeof fetch;const r=await certify('stripe',{CERTIFY_STRIPE_TEST_KEY:'sk_test_supersecret',CERTIFY_STRIPE_ACCOUNT:'acct_123'},f);assert.equal(r.ok,false);assert.ok(!JSON.stringify(r).includes('supersecret'));});
test('media and Seerr suites use read-only calls',async()=>{
 const methods:string[]=[];const f=(async(u:string,i:RequestInit)=>{methods.push(i?.method??'GET');const s=String(u);if(s.endsWith('/Sessions'))return ok([]);if(s.includes('/System/Info'))return ok({Id:'abc',ServerName:'x'});if(s.includes('/Library/VirtualFolders'))return ok([{ItemId:'1',Name:'Movies'}]);return ok({});}) as unknown as typeof fetch;
 const r=await certify('jellyfin',{CERTIFY_JELLYFIN_URL:'https://jf.example.test',CERTIFY_JELLYFIN_KEY:'k',MEDIA_ALLOWED_ORIGINS:'https://jf.example.test'},f);assert.ok(methods.every(m=>m==='GET'));assert.ok(r.checks.some(c=>c.id==='jellyfin.sessions'));
 const s=await certify('seerr',{CERTIFY_SEERR_URL:'https://s.example.test',CERTIFY_SEERR_KEY:'k',SEERR_ALLOWED_ORIGINS:'https://s.example.test'},(async()=>ok({id:1,permissions:2})) as unknown as typeof fetch);assert.equal(s.checks[0]!.status,'pass');
});
