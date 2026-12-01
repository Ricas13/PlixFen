import test from 'node:test';
import assert from 'node:assert/strict';
import {refundEntitlement,outstanding,reclaimable} from '../packages/domain/wholesale-refund.ts';
test('entitlement is proportional and rounds down',()=>{
 assert.equal(refundEntitlement(100n,1000n,500n),50n);assert.equal(refundEntitlement(30n,1000n,333n),9n);assert.equal(refundEntitlement(100n,1000n,1000n),100n);
 for(const bad of [[0n,1n,1n],[1n,0n,1n],[1n,1n,0n],[1n,100n,101n]] as const)assert.throws(()=>refundEntitlement(bad[0],bad[1],bad[2]),/invalid_wholesale_refund/);
});
test('outstanding and reclaimable never go negative',()=>{
 assert.equal(outstanding({entitlement:10n,reclaimed:4n,writtenOff:3n,recovered:3n}),0n);assert.equal(outstanding({entitlement:10n,reclaimed:12n,writtenOff:0n,recovered:0n}),0n);
 assert.equal(reclaimable(10n,4n),4n);assert.equal(reclaimable(3n,50n),3n);assert.equal(reclaimable(5n,-2n),0n);assert.equal(reclaimable(0n,9n),0n);
});
