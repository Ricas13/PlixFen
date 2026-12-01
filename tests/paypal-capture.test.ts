import test from 'node:test';
import assert from 'node:assert/strict';
import {paypalCaptureEvidence} from '../packages/domain/paypal.ts';
const q:any={id:'11111111-1111-4111-8111-111111111111',amountMinor:600,currency:'GBP'};
const order=(cap:Record<string,unknown>={},unit:Record<string,unknown>={})=>({id:'ORDER123456',status:'COMPLETED',intent:'CAPTURE',purchase_units:[{custom_id:q.id,payee:{merchant_id:'MERCH1234567'},amount:{currency_code:'GBP',value:'6.00'},payments:{captures:[{id:'CAPTURE12345',status:'COMPLETED',final_capture:true,amount:{currency_code:'GBP',value:'6.00'},...cap}]},...unit}]});
test('a normal capture is read as quoted',()=>{
 const e=paypalCaptureEvidence(order(),q,'MERCH1234567','ORDER123456');assert.deepEqual([e.amountMinor,e.currency,e.paymentId,e.checkoutId],[600,'GBP','CAPTURE12345',q.id]);
});
test('accept first: what PayPal actually captured is what is recorded, even when it differs from the quote',()=>{
 const less=paypalCaptureEvidence(order({amount:{currency_code:'GBP',value:'4.50'}}),q,'MERCH1234567','ORDER123456');assert.deepEqual([less.amountMinor,less.currency],[450,'GBP']);
 const other=paypalCaptureEvidence(order({amount:{currency_code:'USD',value:'7'}}),q,'MERCH1234567','ORDER123456');assert.deepEqual([other.amountMinor,other.currency],[700,'USD']);
});
test('what identifies the purchase stays strict: order, merchant, our reference, completion and a sane amount',()=>{
 assert.throws(()=>paypalCaptureEvidence(order(),q,'SOMEONEELSE1','ORDER123456'),/paypal_order_mismatch/,'another merchant');
 assert.throws(()=>paypalCaptureEvidence(order({},{custom_id:'22222222-2222-4222-8222-222222222222'}),q,'MERCH1234567','ORDER123456'),/paypal_order_mismatch/,'another checkout');
 assert.throws(()=>paypalCaptureEvidence(order(),q,'MERCH1234567','OTHERORDER99'),/paypal_capture_not_complete/,'another order id');
 assert.throws(()=>paypalCaptureEvidence({...order(),status:'APPROVED'},q,'MERCH1234567','ORDER123456'),/paypal_capture_not_complete/,'not completed');
 for(const bad of [{status:'PENDING'},{final_capture:false},{id:'bad id!'},{amount:{currency_code:'ZZZ',value:'6.00'}},{amount:{currency_code:'GBP',value:'-6'}},{amount:{currency_code:'GBP',value:'0.00'}},{amount:{currency_code:'GBP',value:'6.001'}},{amount:{currency_code:'GBP',value:'1e3'}},{amount:{}}])assert.throws(()=>paypalCaptureEvidence(order(bad),q,'MERCH1234567','ORDER123456'),/paypal_capture_mismatch/,JSON.stringify(bad));
 const two:any=order();two.purchase_units[0].payments.captures.push({...two.purchase_units[0].payments.captures[0],id:'CAPTURE99999'});assert.throws(()=>paypalCaptureEvidence(two,q,'MERCH1234567','ORDER123456'),/paypal_capture_mismatch/,'more than one capture is ambiguous');
});
