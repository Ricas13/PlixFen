import test from 'node:test';
import assert from 'node:assert/strict';
import {csvCell,csvRow,csvHeader,jsonRow,parseRange,fileName,major,type Column} from '../packages/domain/export-format.ts';
const cols:Column[]=[{key:'when',label:'When',type:'date'},{key:'who',label:'Who',type:'text'},{key:'amount',label:'Amount',type:'money'},{key:'ok',label:'Ok',type:'bool'}];
test('CSV quoting follows RFC 4180',()=>{assert.equal(csvCell('a,b','text'),'"a,b"');assert.equal(csvCell('say "hi"','text'),'"say ""hi"""');assert.equal(csvCell('line1\nline2','text'),'"line1\nline2"');assert.equal(csvCell(null,'text'),'');assert.equal(csvCell(undefined,'number'),'');assert.equal(csvCell(new Date('2026-01-02T03:04:05Z'),'date'),'2026-01-02T03:04:05.000Z');assert.equal(csvCell(true,'bool'),'true');});
test('text that a spreadsheet would run as a formula is neutralised; real numbers keep their sign',()=>{
 for(const bad of ['=HYPERLINK("http://evil")','+1+1','-2+3','@SUM(A1)','\tcmd','\rcmd'])assert.ok(csvCell(bad,'text').replace(/^"/,'').startsWith("'"),bad);
 assert.equal(csvCell(-3.5,'money'),'-3.5');assert.equal(csvCell(12,'number'),'12');assert.equal(csvCell('plain','text'),'plain');
});
test('rows and headers',()=>{assert.equal(csvHeader(cols),'when,who,amount,ok\r\n');assert.equal(csvRow(cols,{when:new Date('2026-01-01T00:00:00Z'),who:'=x, y',amount:6,ok:false}),'2026-01-01T00:00:00.000Z,"\'=x, y",6,false\r\n');
 assert.deepEqual(JSON.parse(jsonRow(cols,{when:new Date('2026-01-01T00:00:00Z'),who:null,amount:6.5,ok:true})),{when:'2026-01-01T00:00:00.000Z',who:null,amount:6.5,ok:true});assert.equal(major(600),6);assert.equal(major('1999'),19.99);assert.equal(major(null),null);});
test('ranges are validated and "to" includes the whole day',()=>{
 const r=parseRange('2026-01-01','2026-01-31');assert.equal(r.from!.toISOString(),'2026-01-01T00:00:00.000Z');assert.equal(r.to!.toISOString(),'2026-02-01T00:00:00.000Z');assert.deepEqual(parseRange('',null),{});
 for(const [f,t] of [['2026-13-01',''],['2026-02-30',''],['yesterday',''],['2026-01-05','2026-01-01'],['2026-01-01 ','']] as const)assert.throws(()=>parseRange(f,t),/invalid_range/,f+'/'+t);
 assert.equal(fileName('transactions',r,'csv',new Date('2026-03-01T00:00:00Z')),'plixfen-transactions-2026-01-01_to_2026-01-31.csv');assert.equal(fileName('customers',{},'json',new Date('2026-03-01T00:00:00Z')),'plixfen-customers-start_to_2026-03-01.json');
});
