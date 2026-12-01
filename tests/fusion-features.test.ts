import test from 'node:test';
import assert from 'node:assert/strict';
import {needsStepUp,stepUpFresh,STEP_UP_MINUTES,stepUpPaths} from '../packages/domain/step-up.ts';
import {parseAmount,parseDate} from '../packages/domain/expenses.ts';
import {rankItems,worst,plural} from '../packages/domain/attention.ts';
import {escapeLike,cleanQuery} from '../packages/db/search.ts';
test('step-up covers money, access and outside-pointing changes, never GETs or customers',()=>{
 for(const p of ['/payments/refund','/domains/remove','/email/save','/resellers/suspension','/operations/override'])assert.equal(needsStepUp('POST',p,'admin'),true,p);
 assert.equal(needsStepUp('GET','/payments/refund','admin'),false);assert.equal(needsStepUp('POST','/payments/refund','customer'),false);assert.equal(needsStepUp('POST','/plans','admin'),false);
 assert.ok(stepUpPaths().every(p=>p.startsWith('/')));
});
test('step-up confirmation expires and future stamps are rejected',()=>{
 const now=Date.now();assert.equal(stepUpFresh(null,now),false);assert.equal(stepUpFresh(new Date(now-60_000),now),true);
 assert.equal(stepUpFresh(new Date(now-(STEP_UP_MINUTES*60_000+1)),now),false);assert.equal(stepUpFresh(new Date(now+3_600_000),now),false);
});
test('expense amounts parse strictly to minor units',()=>{
 assert.equal(parseAmount('12'),1200);assert.equal(parseAmount('12.5'),1250);assert.equal(parseAmount('1,200.50'),120050);assert.equal(parseAmount(' 0.01 '),1);
 for(const bad of ['','0','0.00','-5','1.234','abc','1e5','12,34','1,2,3','99999999999.99','NaN','1 2.5x'])assert.throws(()=>parseAmount(bad),/invalid_amount/,bad);
});
test('expense dates must be real, recent and not in the future',()=>{
 const now=new Date('2026-06-15T12:00:00Z');assert.equal(parseDate('2026-06-15',now),'2026-06-15');assert.equal(parseDate('2026-06-16',now),'2026-06-16');
 for(const bad of ['2026-02-30','2026-13-01','06/15/2026','2026-06-18','2010-01-01','','2026-6-1'])assert.throws(()=>parseDate(bad,now),/invalid_date/,bad);
});
test('attention items are ranked by urgency then size, empty ones dropped',()=>{
 const mk=(key:string,severity:'critical'|'warning'|'info',count:number)=>({key,severity,count,title:key,detail:'',href:'/'});
 const r=rankItems([mk('a','info',9),mk('b','warning',1),mk('c','critical',1),mk('d','warning',4),mk('z','critical',0)]);
 assert.deepEqual(r.map(i=>i.key),['c','d','b','a']);assert.equal(worst(r),'critical');assert.equal(worst([]),null);assert.equal(plural(1,'refund'),'1 refund');assert.equal(plural(2,'refund'),'2 refunds');
});
test('search treats wildcards literally and strips control characters',()=>{
 assert.equal(escapeLike('100%_off\\'),'100\\%\\_off\\\\');assert.equal(cleanQuery('  a\u0000b \n c  '),'a b c');assert.equal(cleanQuery('x'.repeat(200)).length,60);
});
