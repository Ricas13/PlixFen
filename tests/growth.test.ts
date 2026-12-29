import test from 'node:test';
import assert from 'node:assert/strict';
import {buckets,growthRanges,isGrowthRange} from '../packages/db/analytics.ts';
import {areaChart,barChart,sparkline,kpi,signed,nice,change,trendOf,flowChart,verdict,verdictCard} from '../apps/web/growth-charts.ts';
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

test('changes read safely: percent only when it means something',()=>{
 assert.deepEqual(change(112,100,String),{dir:'up',text:'12%'});assert.deepEqual(change(92,100,String),{dir:'down',text:'8%'});assert.deepEqual(change(5,5,String),{dir:'same',text:'No change'});
 assert.deepEqual(change(7,0,String),{dir:'up',text:'7'},'nothing to take a percentage of');assert.deepEqual(change(-50,100,n=>'£'+n),{dir:'down',text:'£150'},'a loss is not a percentage');assert.deepEqual(change(5000,10,String),{dir:'up',text:'4990'});assert.deepEqual(change(1001,1000,String),{dir:'up',text:'under 1%'});
 assert.match(kpi({label:'L',value:'5',sub:'s',spark:[1],tip:'t',change:{dir:'down',text:'8%'}}),/gv-change down"><span role="img" aria-label="Down">▼<\/span> 8%/);
});
test('bars are judged against the one before; the unfinished one is not',()=>{
 assert.deepEqual(trendOf(pts([5,8,8,3,1])),['same','up','same','down','part']);
 const h=barChart({id:'t',title:'P',points:pts([5,8,3,-2,1]),format:String,unit:'P',trend:'month'});assert.match(h,/gv-t-up" d/);assert.match(h,/gv-t-down" d/);assert.match(h,/gv-t-part" d/);assert.equal((h.match(/gv-bar gv-neg/g)??[]).length,1);assert.match(h,/unfinished/);assert.match(h,/<td>worse than the month before<\/td>/);
 assert.ok(!/gv-t-/.test(barChart({id:'t',title:'P',points:pts([5,8]),format:String,unit:'P'})),'other pages keep plain bars');
});
test('joined and left chart: one scale, up and down, table, empty',()=>{
 const h=flowChart({id:'f',title:'F',up:pts([3,0,2]),down:pts([1,2,0])});assert.equal((h.match(/gv-bar gv-t-up/g)??[]).length,2);assert.equal((h.match(/gv-bar gv-t-down/g)??[]).length,2);assert.match(h,/5 joined, 3 left/);assert.match(h,/<th>Left<\/th>/);assert.ok(!/NaN|Infinity/.test(h));
 for(const [u,d] of [[[2,0],[0,0]],[[0,0],[2,0]]] as const)assert.ok(!/NaN|Infinity/.test(flowChart({id:'f',title:'F',up:pts([...u]),down:pts([...d])})));assert.match(flowChart({id:'f',title:'F',up:pts([0]),down:pts([0])}),/viz-empty/);
});
test('the headline sentence says what happened, including mixed and empty cases',()=>{
 const v=(paying:number,profit:number,any=true)=>verdict({range:'30 days',joined:14,left:5,paying:change(100+paying,100,String),profit:change(100+profit,100,String),profitNow:'£100',any});
 assert.deepEqual([v(9,9).tone,v(9,9).title],['up','You’re growing']);assert.equal(v(9,9).text,'14 paying customers joined and 5 left in the last 30 days. Profit is £100, up 9% on the 30 days before.');
 assert.deepEqual([v(-9,-9).tone,v(9,-9).title,v(-9,9).title,v(0,0).title,v(0,0,false).title],['down','More customers, less profit','Fewer customers, more profit','Holding steady','Nothing to compare yet']);assert.deepEqual([v(0,3).title,v(0,-3).title],['Earning more','Earning less']);assert.match(verdictCard({tone:'up',title:'<b>',text:'x'}),/&lt;b&gt;/);
});

test('a small chart never prints the same axis label twice',()=>{
 const round=(n:number)=>String(Math.round(n)),ticks=(h:string)=>[...h.matchAll(/viz-ytick"[^>]*>([^<]*)</g)].map(m=>m[1]);
 assert.deepEqual(ticks(areaChart({id:'a',title:'A',series:[{name:'x',cls:'s1',points:pts([0,1])}],format:round})),['0','1']);assert.deepEqual(ticks(barChart({id:'b',title:'B',points:pts([0,1]),format:round,unit:'x'})),['0','1']);assert.equal(ticks(barChart({id:'b',title:'B',points:pts([0,2]),format:round,unit:'x'})).length,3);
});
