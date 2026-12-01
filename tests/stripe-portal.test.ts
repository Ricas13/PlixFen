import test from 'node:test';
import assert from 'node:assert/strict';
import {createStripePortalSession,restoreStripeRecurring} from '../packages/domain/stripe-recurring.ts';
const key='sk_test_123',acct='acct_ABC123',sub='sub_123';
const json=(b:unknown,status=200)=>Response.json(b,{status});
test('portal session is created for the subscription owner on the connected account only',async()=>{
 const seen:string[]=[];
 const f:typeof fetch=async(input,init)=>{const u=new URL(String(input));seen.push(u.pathname);assert.equal(new Headers(init?.headers).get('Stripe-Account'),acct);
  if(u.pathname==='/v1/subscriptions/'+sub)return json({id:sub,livemode:false,customer:'cus_1'});
  const body=new URLSearchParams(String(init?.body));assert.equal(body.get('customer'),'cus_1');assert.equal(body.get('return_url'),'https://plix.example.test/');return json({customer:'cus_1',url:'https://billing.stripe.com/p/session/test_x'});};
 assert.equal(await createStripePortalSession(key,acct,sub,'https://plix.example.test/',f),'https://billing.stripe.com/p/session/test_x');assert.deepEqual(seen,['/v1/subscriptions/'+sub,'/v1/billing_portal/sessions']);
});
test('portal refuses live keys, foreign hosts, wrong customers and insecure return URLs',async()=>{
 const ok:typeof fetch=async(input)=>String(input).includes('/subscriptions/')?json({id:sub,livemode:false,customer:'cus_1'}):json({customer:'cus_1',url:'https://billing.stripe.com/p/x'});
 await assert.rejects(createStripePortalSession('sk_live_1',acct,sub,'https://a.test/',ok),/portal_unavailable/);
 await assert.rejects(createStripePortalSession(key,acct,sub,'http://a.test/',ok),/portal_unavailable/);
 await assert.rejects(createStripePortalSession(key,'acct_bad!',sub,'https://a.test/',ok),/portal_unavailable/);
 const evil:typeof fetch=async(input)=>String(input).includes('/subscriptions/')?json({id:sub,livemode:false,customer:'cus_1'}):json({customer:'cus_1',url:'https://evil.example/p'});await assert.rejects(createStripePortalSession(key,acct,sub,'https://a.test/',evil),/portal_unavailable/);
 const other:typeof fetch=async(input)=>String(input).includes('/subscriptions/')?json({id:sub,livemode:false,customer:'cus_1'}):json({customer:'cus_2',url:'https://billing.stripe.com/p/x'});await assert.rejects(createStripePortalSession(key,acct,sub,'https://a.test/',other),/portal_unavailable/);
 await assert.rejects(createStripePortalSession(key,acct,sub,'https://a.test/',async()=>json({},500)),/portal_unavailable/);
});
test('restore verifies the provider state',async()=>{
 await restoreStripeRecurring(key,acct,sub,async()=>json({id:sub,livemode:false,cancel_at_period_end:false,status:'active'}));
 await assert.rejects(restoreStripeRecurring(key,acct,sub,async()=>json({id:sub,livemode:false,cancel_at_period_end:true,status:'active'})),/recurring_restore_failed/);
 await assert.rejects(restoreStripeRecurring(key,acct,sub,async()=>json({id:sub,livemode:false,cancel_at_period_end:false,status:'canceled'})),/recurring_restore_failed/);
 await assert.rejects(restoreStripeRecurring('rk_live_1',acct,sub,async()=>json({})),/recurring_restore_failed/);
});
