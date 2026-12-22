import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {parseStripeDispute,parsePayPalDispute,nextState,isFinal} from '../packages/domain/disputes.ts';
const secret='whsec_test_abc',now=Math.floor(Date.now()/1000);
const sign=(v:unknown)=>{const raw=Buffer.from(JSON.stringify(v));return {raw,sig:'t='+now+',v1='+createHmac('sha256',secret).update(now+'.').update(raw).digest('hex')};};
const dispute=(over:Record<string,unknown>={},type='charge.dispute.created',top:Record<string,unknown>={})=>({id:'evt_1',type,account:'acct_abc123',livemode:false,data:{object:{id:'dp_1',amount:600,currency:'gbp',payment_intent:'pi_abc',reason:'fraudulent',status:'needs_response',livemode:false,evidence_details:{due_by:now+86400*7},...over}},...top});
test('Stripe dispute events are verified, mapped to a state and read safely',()=>{
 const s=sign(dispute());const e=parseStripeDispute(s.raw,s.sig,secret,now)!;
 assert.deepEqual([e.provider,e.externalId,e.paymentId,e.amountMinor,e.currency,e.reason,e.state],['stripe','dp_1','pi_abc',600,'GBP','fraudulent','open']);assert.ok(e.dueBy&&e.dueBy.getTime()>Date.now());
 for(const [status,state] of [['under_review','under_review'],['warning_under_review','under_review'],['won','won'],['lost','lost'],['charge_refunded','closed']] as const){const x=sign(dispute({status},'charge.dispute.closed'));assert.equal(parseStripeDispute(x.raw,x.sig,secret,now)!.state,state,status);}
 const other=sign({...dispute(),type:'charge.refunded'});assert.equal(parseStripeDispute(other.raw,other.sig,secret,now),null,'not a dispute: ignored');
 assert.throws(()=>parseStripeDispute(s.raw,s.sig.replace(/v1=(.)/,(_m,c)=>'v1='+(c==='0'?'1':'0')),secret,now),/invalid_stripe_signature/,'bad signature');
 for(const other of [dispute({currency:'jpy'}),dispute({payment_intent:null})]){const x=sign(other);assert.equal(parseStripeDispute(x.raw,x.sig,secret,now),null,'not something PlixFen sells: ignored');}
 for(const bad of [dispute({livemode:true}),dispute({status:'mystery'}),dispute({amount:0}),dispute({payment_intent:'../x'}),dispute({id:'nope'})]){const x=sign(bad);assert.throws(()=>parseStripeDispute(x.raw,x.sig,secret,now),/invalid_dispute_event/);}
 const live=sign(dispute({},'charge.dispute.created',{livemode:true}));assert.throws(()=>parseStripeDispute(live.raw,live.sig,secret,now),/live_payments_disabled/);
});
const pp=(over:Record<string,unknown>={},type='CUSTOMER.DISPUTE.CREATED')=>({id:'WH-1AB-2CD',event_type:type,resource:{dispute_id:'PP-D-123',reason:'MERCHANDISE_OR_SERVICE_NOT_RECEIVED',status:'OPEN',dispute_amount:{currency_code:'GBP',value:'6.00'},disputed_transactions:[{seller_transaction_id:'5O190127TN364715T'}],seller_response_due_date:'2030-01-01T00:00:00.000Z',...over}});
test('PayPal dispute events are read in their documented format',()=>{
 const e=parsePayPalDispute(pp(),'ACCT1')!;assert.deepEqual([e.provider,e.externalId,e.paymentId,e.amountMinor,e.currency,e.state],['paypal','PP-D-123','5O190127TN364715T',600,'GBP','open']);assert.equal(e.reason,'merchandise_or_service_not_received');
 assert.equal(parsePayPalDispute(pp({status:'UNDER_REVIEW'}),'A')!.state,'under_review');
 assert.equal(parsePayPalDispute(pp({status:'RESOLVED',dispute_outcome:{outcome_code:'RESOLVED_SELLER_FAVOUR'}},'CUSTOMER.DISPUTE.RESOLVED'),'A')!.state,'won');
 assert.equal(parsePayPalDispute(pp({status:'RESOLVED',dispute_outcome:{outcome_code:'RESOLVED_BUYER_FAVOUR'}},'CUSTOMER.DISPUTE.RESOLVED'),'A')!.state,'lost');
 assert.equal(parsePayPalDispute({id:'WH-1',event_type:'PAYMENT.CAPTURE.COMPLETED',resource:{}},'A'),null);
 for(const bad of [pp({dispute_amount:{currency_code:'GBP',value:'-1'}}),pp({dispute_amount:{currency_code:'ZZZ',value:'5'}}),pp({disputed_transactions:[]}),pp({dispute_id:'x'})])assert.throws(()=>parsePayPalDispute(bad,'A'),/invalid_dispute_event/);
});
test('a dispute only moves forward',()=>{
 assert.equal(nextState('open','under_review'),'under_review');assert.equal(nextState('open','won'),'won');
 assert.equal(nextState('lost','open'),'lost','a late "open" never reopens a decided dispute');assert.equal(nextState('won','under_review'),'won');
 assert.equal(nextState(null,'open'),'open');assert.ok(isFinal('lost')&&isFinal('won')&&isFinal('closed')&&!isFinal('open'));
});
