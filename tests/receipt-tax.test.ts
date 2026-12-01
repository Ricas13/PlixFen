import test from 'node:test';import assert from 'node:assert/strict';import {inclusiveTax,receiptTax,parseTaxForm} from '../packages/domain/receipt-tax.ts';
test('tax contained in a tax-inclusive price',()=>{
 assert.equal(inclusiveTax(1200n,2000),200n);assert.equal(inclusiveTax(600n,2000),100n);assert.equal(inclusiveTax(999n,2000),167n);assert.equal(inclusiveTax(0n,2000),0n);assert.equal(inclusiveTax(500n,0),0n);
 for(const g of [1n,7n,99n,1234n,99999n])for(const r of [500,1700,2000,2500]){const t=inclusiveTax(g,r),net=g-t;assert.ok(t>=0n&&t<=g);assert.ok(Math.abs(Number(net*BigInt(r)/10000n)-Number(t))<=1,'net*rate ≈ tax');}
});
test('receipt shows nothing when no tax is charged',()=>{assert.equal(receiptTax(600n,null),null);assert.equal(receiptTax(600n,{rate_bps:0,label:'VAT'}),null);const t=receiptTax(600n,{rate_bps:2000,label:'VAT'});assert.equal(t?.taxMinor,100n);assert.equal(t?.netMinor,500n);});
test('rate form is validated',()=>{
 assert.deepEqual(parseTaxForm({rate:'20',label:'VAT',legal:'Joe Ltd',reg:'GB123'}),{rateBps:2000,label:'VAT',legalName:'Joe Ltd',registrationNumber:'GB123'});assert.equal(parseTaxForm({rate:'7.5',label:'',legal:'',reg:''}).rateBps,750);
 for(const bad of [{rate:'-1'},{rate:'101'},{rate:'abc'},{rate:'20',label:'x'.repeat(31)},{rate:'20',label:'<b>'},{rate:'20',legal:'x'.repeat(201)}])assert.throws(()=>parseTaxForm({label:'T',legal:'',reg:'',...bad} as {rate:string;label:string;legal:string;reg:string}),/invalid_tax/);
});
