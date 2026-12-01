// Currencies the platform can safely charge. All are two-decimal currencies supported by BOTH Stripe and PayPal; minimum charges are
// Stripe's published minimums (docs.stripe.com/currencies), never below the platform's own 0.50 floor. Zero-decimal currencies (JPY, KRW...)
// are deliberately excluded: every amount in the system is stored in hundredths.
export type Currency={code:string;name:string;symbol:string;minMinor:number};
export const currencies:Currency[]=[
 {code:'GBP',name:'British pound',symbol:'£',minMinor:50},{code:'EUR',name:'Euro',symbol:'€',minMinor:50},{code:'USD',name:'US dollar',symbol:'$',minMinor:50},
 {code:'AUD',name:'Australian dollar',symbol:'A$',minMinor:50},{code:'CAD',name:'Canadian dollar',symbol:'C$',minMinor:50},{code:'CHF',name:'Swiss franc',symbol:'CHF',minMinor:50},
 {code:'CZK',name:'Czech koruna',symbol:'Kč',minMinor:1500},{code:'DKK',name:'Danish krone',symbol:'kr',minMinor:250},{code:'HKD',name:'Hong Kong dollar',symbol:'HK$',minMinor:400},
 {code:'ILS',name:'Israeli shekel',symbol:'₪',minMinor:50},{code:'MXN',name:'Mexican peso',symbol:'Mex$',minMinor:1000},{code:'NOK',name:'Norwegian krone',symbol:'kr',minMinor:300},
 {code:'NZD',name:'New Zealand dollar',symbol:'NZ$',minMinor:50},{code:'PLN',name:'Polish złoty',symbol:'zł',minMinor:200},{code:'SEK',name:'Swedish krona',symbol:'kr',minMinor:300},
 {code:'SGD',name:'Singapore dollar',symbol:'S$',minMinor:50}
];
export const currencyCodes=currencies.map(c=>c.code);
export const isSupportedCurrency=(c:unknown):c is string=>typeof c==='string'&&currencyCodes.includes(c);
export const minChargeMinor=(c:string)=>currencies.find(x=>x.code===c)?.minMinor??50;
const fold=(s:string)=>s.normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/\s+/g,'');
// Bare symbols that several currencies share: the person must pick.
const shared:Record<string,string[]>={'$':['USD','AUD','CAD','NZD','SGD','HKD','MXN'],'kr':['DKK','NOK','SEK'],'kr.':['DKK','NOK','SEK'],'fr':['CHF'],'fr.':['CHF']};
const alias:Record<string,string>={'£':'GBP','€':'EUR','₪':'ILS','kc':'CZK','kč':'CZK','zl':'PLN','zł':'PLN','us$':'USD','usd$':'USD','a$':'AUD','au$':'AUD','c$':'CAD','ca$':'CAD','cad$':'CAD','nz$':'NZD','s$':'SGD','sg$':'SGD','hk$':'HKD','mex$':'MXN','mx$':'MXN','pound':'GBP','pounds':'GBP','sterling':'GBP','euro':'EUR','euros':'EUR','dollar':'USD','dollars':'USD','shekel':'ILS','franc':'CHF','francs':'CHF','zloty':'PLN','koruna':'CZK','peso':'MXN'};
export type Parsed={ok:true;code:string}|{ok:false;reason:'empty'|'unknown'|'ambiguous';choices?:string[]};
// Accepts an ISO code (any case), a symbol (£ € ₪ zł Kč A$ ...) or a common name. "$" and "kr" are ambiguous and return the choices.
export function parseCurrency(input:string):Parsed{
 const raw=input.trim();if(!raw)return {ok:false,reason:'empty'};if(raw.length>20)return {ok:false,reason:'unknown'};
 const up=raw.toUpperCase();if(/^[A-Z]{3}$/.test(up)&&isSupportedCurrency(up))return {ok:true,code:up};
 const f=fold(raw),lower=raw.toLowerCase().replace(/\s+/g,'');
 if(Object.hasOwn(shared,lower))return shared[lower]!.length===1?{ok:true,code:shared[lower]![0]!}:{ok:false,reason:'ambiguous',choices:shared[lower]};
 const a=(Object.hasOwn(alias,lower)?alias[lower]:undefined)??(Object.hasOwn(alias,f)?alias[f]:undefined);if(a)return {ok:true,code:a};
 const byName=currencies.find(c=>fold(c.name)===f);if(byName)return {ok:true,code:byName.code};
 return {ok:false,reason:'unknown'};
}
export const symbolFor=(code:string)=>currencies.find(c=>c.code===code)?.symbol??code;
export const currencyLabel=(code:string)=>{const c=currencies.find(x=>x.code===code);return c?c.code+' · '+c.name+' ('+c.symbol+')':code;};
