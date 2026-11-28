import test from 'node:test';import assert from 'node:assert/strict';import {remainingPaidValue,roundHalfUp,upgradeQuote,changeTiming,membershipAllowsSales,activeCustomerCount} from '../packages/domain/commercial.ts';
const segment={startMs:0n,endMs:30n,paidMinor:600n,refundedMinor:0n,currency:'GBP'};
test('remaining paid amount is calculated from actual cash',()=>assert.equal(roundHalfUp(remainingPaidValue({...segment,paidMinor:400n},15n)),200n));
test('refund reduces remaining value',()=>assert.equal(roundHalfUp(remainingPaidValue({...segment,refundedMinor:200n},15n)),200n));
test('upgrade charges only incremental remaining value',()=>assert.deepEqual(upgradeQuote(segment,1000n,'GBP',15n),{additionalMinor:200n,unusedMinor:0n}));
test('unused value preserved',()=>assert.deepEqual(upgradeQuote(segment,400n,'GBP',15n),{additionalMinor:0n,unusedMinor:100n}));
test('cross currency cannot silently misprice',()=>assert.throws(()=>upgradeQuote(segment,1000n,'USD',15n),/fx_quote_required/));
test('at expiry remaining value zero',()=>assert.equal(roundHalfUp(remainingPaidValue(segment,30n)),0n));
test('upgrade immediate only after settlement',()=>assert.equal(changeTiming({streams:2,libraryGroups:['movies']},{streams:4,libraryGroups:['movies','4k']}),'immediate_after_settlement'));
test('downgrade at renewal',()=>assert.equal(changeTiming({streams:4,libraryGroups:['movies','4k']},{streams:2,libraryGroups:['movies']}),'renewal'));
test('mixed changes do not silently drop features',()=>assert.equal(changeTiming({streams:4,libraryGroups:['movies']},{streams:2,libraryGroups:['movies','4k']}),'review_mixed_change'));
test('membership limit includes reservations',()=>assert.equal(membershipAllowsSales({status:'active',mode:'membership',paidThroughMs:20,customerLimit:10},10,9,1),false));
test('suspended reseller cannot sell',()=>assert.equal(membershipAllowsSales({status:'suspended',mode:'credits',paidThroughMs:null,customerLimit:null},10,0,0),false));
test('customer counted once, expired and unpaid excluded',()=>assert.equal(activeCustomerCount([{customerId:'a',state:'paid',periodEndMs:20},{customerId:'a',state:'paid',periodEndMs:30},{customerId:'b',state:'pending_payment',periodEndMs:30},{customerId:'c',state:'paid',periodEndMs:10}],10),1));

test('multi-period upgrade preserves paid future and additive value',async()=>{const {multiPeriodUpgradeQuote}=await import('../packages/domain/commercial.ts');const seg=(startMs:bigint,endMs:bigint,paidMinor:bigint)=>({startMs,endMs,paidMinor,refundedMinor:0n,currency:'GBP'});assert.deepEqual(multiPeriodUpgradeQuote([seg(0n,30n,600n),seg(30n,60n,600n)],1000n,30n,'GBP',15n,60n),{additionalMinor:600n,unusedMinor:0n});assert.deepEqual(multiPeriodUpgradeQuote([seg(0n,30n,600n),seg(15n,30n,200n)],1400n,30n,'GBP',15n,30n),{additionalMinor:200n,unusedMinor:0n});});
