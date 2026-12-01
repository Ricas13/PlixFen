import test from 'node:test';import assert from 'node:assert/strict';import {needsStepUp} from '../packages/domain/step-up.ts';import {parseCurrency} from '../packages/domain/currency.ts';
test('actions that move money, create access or create standing credentials ask for the password again',()=>{
 for(const p of ['/grants/add','/grants/void','/repairs/assign','/repairs/resolve','/developers/token/create','/developers/webhook/add','/developers/webhook/enable','/payments/refund','/customers/erase'])assert.equal(needsStepUp('POST',p,'admin'),true,p);
 assert.equal(needsStepUp('POST','/grants/add','customer'),false,'customers are not asked (they cannot do it at all)');assert.equal(needsStepUp('GET','/grants/add','admin'),false);
});
test('inherited object properties are never read as currencies',()=>{
 for(const x of ['__proto__','constructor','toString','hasOwnProperty','valueOf'])assert.deepEqual(parseCurrency(x),{ok:false,reason:'unknown'},x);
 assert.deepEqual(parseCurrency('£'),{ok:true,code:'GBP'});assert.equal((parseCurrency('$') as any).reason,'ambiguous');
});
