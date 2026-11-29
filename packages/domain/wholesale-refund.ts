// Proportional entitlement refunded from wholesale funding. Rounded down so the platform never
// reclaims more than the refunded share of what was purchased.
export function refundEntitlement(purchasedUnits:bigint,priceMinor:bigint,refundedMinor:bigint){
 if(purchasedUnits<=0n||priceMinor<=0n||refundedMinor<=0n||refundedMinor>priceMinor)throw Error('invalid_wholesale_refund');
 return purchasedUnits*refundedMinor/priceMinor;
}
export type CaseAmounts={entitlement:bigint;reclaimed:bigint;writtenOff:bigint;recovered:bigint};
export const outstanding=(c:CaseAmounts)=>{const o=c.entitlement-c.reclaimed-c.writtenOff-c.recovered;return o>0n?o:0n;};
// Units that may be reclaimed automatically: only unspent, unreserved funding, never below zero.
export function reclaimable(outstandingUnits:bigint,availableUnits:bigint){if(availableUnits<=0n||outstandingUnits<=0n)return 0n;return outstandingUnits<availableUnits?outstandingUnits:availableUnits;}
