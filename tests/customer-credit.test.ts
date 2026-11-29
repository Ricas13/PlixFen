import test from 'node:test';
import assert from 'node:assert/strict';
import {creditToApply,MIN_CHARGE_MINOR} from '../packages/db/customer-credit.ts';
test('credit never lowers a charge below the processor minimum and never exceeds the balance',()=>{
 assert.equal(MIN_CHARGE_MINOR,50);
 assert.equal(creditToApply(600,290n),290n);assert.equal(creditToApply(300,290n),250n,'floor of 50 respected, remainder stays');assert.equal(creditToApply(600,1000n),550n);
 assert.equal(creditToApply(50,500n),0n);assert.equal(creditToApply(40,500n),0n);assert.equal(creditToApply(600,0n),0n);assert.throws(()=>creditToApply(-1,5n),/invalid_amount/);assert.throws(()=>creditToApply(1.5,5n),/invalid_amount/);
});
