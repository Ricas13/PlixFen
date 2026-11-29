import test from 'node:test';
import assert from 'node:assert/strict';
import {compareRecords} from '../packages/domain/reconciliation.ts';
const i=(id:string,a=600,r=0)=>({externalId:id,amountMinor:a,currency:'GBP',refundedMinor:r});
const p=(id:string,a=600,r=0,ok=true)=>({externalId:id,amountMinor:a,currency:'GBP',refundedMinor:r,succeeded:ok});
test('matching records produce no findings',()=>assert.deepEqual(compareRecords([i('a'),i('b',600,200)],[p('a'),p('b',600,200)],true),[]));
test('detects missing webhook, missing processor record, amount, refund and status differences',()=>{
 const f=compareRecords([i('a'),i('gone'),i('amt',600),i('ref',600,0),i('bad')],[p('a'),p('amt',700),p('ref',600,300),p('extra'),p('bad',600,0,false)],true);
 assert.deepEqual(f.map(x=>x.kind+':'+x.externalId).sort(),['amount_mismatch:amt','missing_at_processor:gone','missing_internal:extra','refund_mismatch:ref','status_mismatch:bad']);
});
test('absence at processor is ignored when the processor listing is incomplete; failed payments are not missing_internal',()=>{
 assert.deepEqual(compareRecords([i('a')],[],false),[]);assert.deepEqual(compareRecords([],[p('x',600,0,false)],true),[]);
});
