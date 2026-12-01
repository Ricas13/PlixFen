import test from 'node:test';
import assert from 'node:assert/strict';
import {chart,niceMax,moneyFmt,intFmt} from '../apps/web/charts.ts';
const pts=(v:number[])=>v.map((value,i)=>({label:'d'+i,value}));
test('niceMax picks readable axis maxima',()=>{assert.equal(niceMax(0),1);assert.equal(niceMax(0.4),0.5);assert.equal(niceMax(14.8),20);assert.equal(niceMax(1500),2000);assert.equal(niceMax(5),5);assert.equal(niceMax(7),10);});
test('bar chart has a zero baseline, per-mark titles, selective labels, a table view and an accessible summary',()=>{
 const html=chart({id:'t',title:'Payments',points:pts([5,0,20,10]),format:intFmt,kind:'bar',ariaUnit:'Amount'});
 assert.match(html,/role="img"/);assert.match(html,/aria-label="Payments\. Peak 20 on d2\. Latest 10\."/);assert.equal((html.match(/<title>/g)??[]).length,4);assert.equal((html.match(/class="viz-label"/g)??[]).length,2,'only peak and latest are labelled');
 assert.equal((html.match(/class="viz-bar"/g)??[]).length,3,'zero values draw no bar');assert.match(html,/View as table/);assert.match(html,/<td>d2<\/td><td>20<\/td>/);
});
test('line chart marks the latest point and never labels every point',()=>{const html=chart({id:'l',title:'Customers',points:pts([1,2,3,4,5,6,7,8]),format:intFmt,kind:'line',ariaUnit:'Customers'});assert.match(html,/class="viz-line"/);assert.match(html,/class="viz-area"/);assert.ok((html.match(/class="viz-label"/g)??[]).length<=2);});
test('empty and all-zero data render an explanation instead of a blank plot',()=>{for(const p of [[],pts([0,0,0])]){const html=chart({id:'e',title:'Revenue',points:p,format:intFmt,kind:'bar',ariaUnit:'x',emptyText:'Nothing yet'});assert.match(html,/Nothing yet/);assert.doesNotMatch(html,/<svg/);}});
test('user-controlled text is escaped',()=>{const html=chart({id:'x',title:'<img onerror=alert(1)>',points:[{label:'"><script>',value:3}],format:intFmt,kind:'bar',ariaUnit:'<b>'});assert.doesNotMatch(html,/<img|<script|<b>/);});
test('money format uses the currency and handles unknown codes',()=>{assert.match(moneyFmt('GBP')(1481),/£14\.81/);assert.equal(moneyFmt('NOPE')(100),'NOPE 1.00');});
