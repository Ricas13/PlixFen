import test from 'node:test';
import assert from 'node:assert/strict';
import {buckets,growthRanges,isGrowthRange} from '../packages/db/analytics.ts';
import {areaChart,barChart,sparkline,kpi,signed,nice} from '../apps/web/growth-charts.ts';
const now=new Date(Date.UTC(2026,10,29,15,30));
test('time frames produce contiguous, non-overlapping buckets ending today',()=>{
 for(const k of Object.keys(growthRanges) as (keyof typeof growthRanges)[]){const b=buckets(k,now);assert.equal(b.length,growthRanges[k].n,k);for(let i=1;i<b.length;i++)assert.equal(b[i]!.start.getTime(),b[i-1]!.end.getTime(),k+' contiguous');assert.ok(b.at(-1)!.end.getTime()>now.getTime()&&b.at(-1)!.start.getTime()<=now.getTime(),k+' covers now');}
 assert.equal(buckets('7d',now).at(-1)!.label,'11-29');assert.equal(buckets('12m',now)[0]!.label,'2025-12');assert.equal(buckets('12m',now).at(-1)!.label,'2026-11');assert.equal(buckets('90d',now).length,13);
 assert.equal(isGrowthRange('30d'),true);assert.equal(isGrowthRange('1y'),false);for(const bad of ['constructor','__proto__','toString',''])assert.equal(isGrowthRange(bad),false,bad);
});
const pts=(v:number[])=>v.map((value,i)=>({label:'p'+i,value}));
test('area chart: gradient line, interactive data, table, summary and escaping',()=>{
 const h=areaChart({id:'t1',title:'Cust <b>',series:[{name:'All',cls:'s1',points:pts([1,3,6,10])},{name:'Paying',cls:'s2',points:pts([0,2,4,7])}],format:String});
 assert.match(h,/<linearGradient id="t1-s1"/);assert.match(h,/class="gv-line gv-s1"/);assert.match(h,/data-gv="/);assert.match(h,/View as table/);assert.match(h,/role="img" aria-label="Cust &lt;b&gt;\. All now 10, Paying now 7\./);assert.ok(!h.includes('<b>'));
 assert.match(areaChart({id:'e',title:'E',series:[{name:'x',cls:'s1',points:pts([0,0])}],format:String}),/viz-empty/);
});
test('bar chart: zero baseline, negative bars below it, rounded ends, empty state',()=>{
 const h=barChart({id:'b1',title:'Profit',points:pts([5,-3,8]),format:n=>'£'+n,unit:'Profit'});assert.match(h,/gv-zero/);assert.equal((h.match(/class="gv-bar gv-neg"/g)??[]).length,1);assert.equal((h.match(/class="gv-bar gv-s1"/g)??[]).length,2);assert.match(h,/£-3|£−3|-3/);
 assert.match(barChart({id:'b2',title:'x',points:pts([0,0,0]),format:String,unit:'x'}),/viz-empty/);
});
test('helpers: sparkline, KPI card, signed deltas, nice scale',()=>{assert.match(sparkline([1,2,3]),/gv-line/);assert.ok(!/gv-line/.test(sparkline([0,0])));assert.match(kpi({label:'L',value:'5',sub:'+1',spark:[1,2],tip:'hello "x"',good:true}),/data-tip="hello &quot;x&quot;"/);assert.equal(signed(3,String),'+3');assert.equal(signed(-2,String),'−2');assert.equal(signed(0,String),'0');assert.equal(nice(73),100);assert.equal(nice(0),1);});
