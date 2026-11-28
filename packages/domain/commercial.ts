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
