import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCurrency,isSupportedCurrency,minChargeMinor,currencies,currencyLabel,symbolFor} from '../packages/domain/currency.ts';
import {creditToApply} from '../packages/db/customer-credit.ts';
test('symbols, codes and names resolve to a supported currency',()=>{
 for(const [i,c] of [['£','GBP'],['€','EUR'],['gbp','GBP'],[' sek ','SEK'],['zł','PLN'],['zl','PLN'],['Kč','CZK'],['₪','ILS'],['A$','AUD'],['NZ$','NZD'],['S$','SGD'],['HK$','HKD'],['US$','USD'],['pounds','GBP'],['Euro','EUR'],['Swiss franc','CHF'],['Polish złoty','PLN']] as const)assert.deepEqual(parseCurrency(i),{ok:true,code:c},i);
});
test('shared symbols ask the person to choose; junk is refused',()=>{
 const d=parseCurrency('$');assert.equal(d.ok,false);assert.equal(d.ok===false&&d.reason,'ambiguous');assert.ok(d.ok===false&&d.choices!.includes('USD')&&d.choices!.includes('AUD'));
 const k=parseCurrency('kr');assert.deepEqual(k.ok===false&&k.choices,['DKK','NOK','SEK']);
 for(const bad of ['','   ','JPY','BTC','dollars?!','x'.repeat(40),'<script>'])assert.equal(parseCurrency(bad).ok,false,bad);assert.equal((parseCurrency('') as any).reason,'empty');assert.equal((parseCurrency('JPY') as any).reason,'unknown');
});
test('supported list: two-decimal currencies only, minimums from Stripe, never below the 0.50 floor',()=>{
 assert.equal(currencies.length,16);assert.equal(isSupportedCurrency('JPY'),false);assert.equal(isSupportedCurrency('gbp'),false);assert.equal(isSupportedCurrency('SEK'),true);assert.equal(isSupportedCurrency(undefined),false);
 assert.deepEqual([minChargeMinor('GBP'),minChargeMinor('CZK'),minChargeMinor('MXN'),minChargeMinor('DKK'),minChargeMinor('HKD')],[50,1500,1000,250,400]);for(const c of currencies)assert.ok(c.minMinor>=50,c.code);
 assert.equal(currencyLabel('PLN'),'PLN · Polish złoty (zł)');assert.equal(symbolFor('EUR'),'€');
});
test('customer credit respects each currency minimum charge',()=>{assert.equal(creditToApply(2000,5000n,'CZK'),500n,'CZK floor is 15.00');assert.equal(creditToApply(300,290n,'GBP'),250n,'GBP keeps the 0.50 floor');assert.equal(creditToApply(300,290n),250n);});

test('plan validation refuses prices no processor would accept, but allows free plans',async()=>{
 const {validatePlan,DomainError}=await import('../packages/domain/catalogue.ts');
 const actor={id:'u',organisationId:'o',sellerId:'s',role:'admin' as const};
 const base:any={id:'p',organisationId:'o',sellerId:'s',name:'Plan',provider:'jellyfin',priceMinor:600,currency:'GBP',durationDays:30,billing:'recurring',streams:1,libraryGroups:[],serverIds:[],published:false};
 const srv=[{id:'x',organisationId:'o',provider:'jellyfin',available:true,streamLimitVerified:true}] as any;
 const tryIt=(price:number,currency:string)=>{try{validatePlan(actor,{...base,priceMinor:price,currency,serverIds:['x']},srv);return 'ok';}catch(e){return e instanceof DomainError?e.code:'other:'+(e as Error).message;}};
 assert.equal(tryIt(10,'GBP'),'price_below_minimum');assert.equal(tryIt(49,'USD'),'price_below_minimum');assert.equal(tryIt(500,'CZK'),'price_below_minimum','5 CZK is below the 15 CZK minimum');assert.equal(tryIt(1500,'CZK'),'ok');
 assert.equal(tryIt(0,'GBP'),'ok','a free plan is allowed');assert.equal(tryIt(50,'GBP'),'ok');
});
