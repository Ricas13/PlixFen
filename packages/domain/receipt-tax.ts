// Tax contained in a tax-inclusive amount: tax = gross * rate / (10000 + rate), rounded half up, in exact integer arithmetic.
export function inclusiveTax(grossMinor:bigint,rateBps:number){
 if(grossMinor<0n||!Number.isInteger(rateBps)||rateBps<0||rateBps>10000)throw Error('invalid_tax');
 const d=BigInt(10000+rateBps);return (grossMinor*BigInt(rateBps)*2n+d)/(d*2n);
}
export type ReceiptTax={rateBps:number;label:string;taxMinor:bigint;netMinor:bigint}|null;
export function receiptTax(grossMinor:bigint,rate:{rate_bps:number;label:string}|null|undefined):ReceiptTax{
 if(!rate||rate.rate_bps===0)return null;const tax=inclusiveTax(grossMinor,rate.rate_bps);return {rateBps:rate.rate_bps,label:rate.label,taxMinor:tax,netMinor:grossMinor-tax};
}
export function parseTaxForm(f:{rate:string;label:string;legal:string;reg:string}){
 const pct=Number(String(f.rate).trim());if(!Number.isFinite(pct)||pct<0||pct>100)throw Error('invalid_tax');
 const bps=Math.round(pct*100);const label=String(f.label).trim()||'Tax';
 if(label.length>30||/[\x00-\x1f\x7f<>]/.test(label))throw Error('invalid_tax');
 const clean=(v:string,n:number)=>{const x=String(v).trim();if(x.length>n||/[\x00-\x1f\x7f<>]/.test(x))throw Error('invalid_tax');return x||null;};
 return {rateBps:bps,label,legalName:clean(f.legal,200),registrationNumber:clean(f.reg,60)};
}
