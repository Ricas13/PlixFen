import test from 'node:test';import assert from 'node:assert/strict';import {mergeRule,quoteWholesale} from '../packages/domain/wholesale.ts';
const formula={mode:'formula',durationDays:30,includedStreams:2,baseUnits:'1000',extraStreamUnits:'500',libraryUnits:{movies:'0',uhd:'1000'}};
const fixed={mode:'fixed',durationDays:30,streams:4,libraryGroups:['movies','uhd'],units:'2500'};
test('fixed exact quote overrides formula and order does not matter',()=>{const p=mergeRule(mergeRule(null,formula),fixed);assert.equal(quoteWholesale(p,4,['uhd','movies'],30),2500n);assert.equal(quoteWholesale(p,3,['movies','uhd'],30),2500n);});
test('missing duration or library fails closed',()=>{const p=mergeRule(null,formula);assert.throws(()=>quoteWholesale(p,2,['missing'],30),/rate_unconfigured/);assert.throws(()=>quoteWholesale(p,2,['movies'],90),/rate_unconfigured/);});
test('new rule version does not mutate previous rate',()=>{const old=mergeRule(null,fixed);const next=mergeRule(old,{...fixed,units:'3000'});assert.equal(quoteWholesale(old,4,['movies','uhd'],30),2500n);assert.equal(quoteWholesale(next,4,['movies','uhd'],30),3000n);});
test('duplicate exact rules rejected',()=>assert.throws(()=>quoteWholesale({rules:[fixed,fixed]},4,['movies','uhd'],30),/ambiguous_rate/));
