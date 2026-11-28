import {DomainError} from './catalogue.ts';
export type PaidSegment=Readonly<{startMs:bigint;endMs:bigint;paidMinor:bigint;refundedMinor:bigint;currency:string}>;
export type Fraction=Readonly<{numerator:bigint;denominator:bigint}>;
export function remainingPaidValue(segment:PaidSegment,at:bigint):Fraction {
 const {startMs,endMs,paidMinor,refundedMinor}=segment;
 if(endMs<=startMs||paidMinor<0n||refundedMinor<0n||refundedMinor>paidMinor)throw new DomainError('invalid_paid_segment');
 const remaining=at<=startMs?endMs-startMs:at>=endMs?0n:endMs-at;
 return {numerator:(paidMinor-refundedMinor)*remaining,denominator:endMs-startMs};
}
export function roundHalfUp(f:Fraction){if(f.denominator<=0n||f.numerator<0n)throw new DomainError('invalid_fraction');return (2n*f.numerator+f.denominator)/(2n*f.denominator);}
export function upgradeQuote(segment:PaidSegment,newPeriodPriceMinor:bigint,currency:string,at:bigint){
 if(currency!==segment.currency)throw new DomainError('fx_quote_required');
 if(newPeriodPriceMinor<0n)throw new DomainError('invalid_price');
 const old=remainingPaidValue(segment,at);
 const next=remainingPaidValue({...segment,paidMinor:newPeriodPriceMinor,refundedMinor:0n},at);
 const delta=next.numerator-old.numerator;
 return {additionalMinor:roundHalfUp({numerator:delta>0n?delta:0n,denominator:old.denominator}),unusedMinor:roundHalfUp({numerator:delta<0n?-delta:0n,denominator:old.denominator})};
}
export type Entitlements=Readonly<{streams:number;libraryGroups:readonly string[]}>;
export function changeTiming(before:Entitlements,after:Entitlements){
 const removes=after.streams<before.streams||before.libraryGroups.some(x=>!after.libraryGroups.includes(x));
 const adds=after.streams>before.streams||after.libraryGroups.some(x=>!before.libraryGroups.includes(x));
 if(removes&&adds)return 'review_mixed_change';if(removes)return 'renewal';if(adds)return 'immediate_after_settlement';return 'unchanged';
}
export function membershipAllowsSales(agreement:{status:string;mode:string;paidThroughMs:number|null;customerLimit:number|null},at:number,activeCustomers:number,reservedCustomers:number){
 if(agreement.status!=='active')return false;
 if(agreement.mode==='credits')return true;
 return agreement.mode==='membership'&&agreement.paidThroughMs!==null&&agreement.paidThroughMs>at&&agreement.customerLimit!==null&&activeCustomers+reservedCustomers<agreement.customerLimit;
}
export function activeCustomerCount(rows:readonly {customerId:string;state:string;periodEndMs:number}[],at:number){
 return new Set(rows.filter(r=>r.state==='paid'&&r.periodEndMs>at).map(r=>r.customerId)).size;
}

// Exact rational arithmetic across prepaid periods and prior paid upgrades.
// No rounding is performed until the final charge. Paid intervals may overlap
// only for additional payments on a previously purchased interval.
export function multiPeriodUpgradeQuote(segments:readonly PaidSegment[],newPeriodPriceMinor:bigint,durationMs:bigint,currency:string,at:bigint,periodEnd:bigint){
 if(durationMs<=0n||periodEnd<=at||newPeriodPriceMinor<0n||!segments.length||segments.length>100)throw new DomainError('invalid_paid_segment');
 let value:Fraction={numerator:0n,denominator:1n};
 const gcd=(a:bigint,b:bigint):bigint=>b===0n?a:gcd(b,a%b);
 const plus=(a:Fraction,b:Fraction):Fraction=>{const n=a.numerator*b.denominator+b.numerator*a.denominator,d=a.denominator*b.denominator,g=gcd(n,d);return {numerator:n/g,denominator:d/g};};
 for(const s of segments){if(s.currency!==currency||s.endMs>periodEnd)throw new DomainError('invalid_paid_segment');value=plus(value,remainingPaidValue(s,at));}
 const next={numerator:newPeriodPriceMinor*(periodEnd-at),denominator:durationMs};
 const delta=next.numerator*value.denominator-value.numerator*next.denominator,denominator=next.denominator*value.denominator;
 return {additionalMinor:roundHalfUp({numerator:delta>0n?delta:0n,denominator}),unusedMinor:roundHalfUp({numerator:delta<0n?-delta:0n,denominator})};
}
