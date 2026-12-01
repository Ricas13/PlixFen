// Half-up rounding of an exclusive tax amount in basis points; exact integer arithmetic.
export function computeTax(subtotalMinor:bigint,rateBps:number){
 if(subtotalMinor<0n||!Number.isInteger(rateBps)||rateBps<0||rateBps>10000)throw Error('invalid_tax');
 return (subtotalMinor*BigInt(rateBps)+5000n)/10000n;
}
export function formatInvoiceNumber(prefix:string,seq:bigint,issued:Date){
 if(!/^[A-Z0-9-]{2,12}$/.test(prefix)||seq<=0n)throw Error('invalid_invoice_number');
 return prefix+'-'+issued.getUTCFullYear()+'-'+String(seq).padStart(6,'0');
}
export function dueDate(issued:Date,termsDays:number){if(!Number.isInteger(termsDays)||termsDays<0||termsDays>120)throw Error('invalid_terms');return new Date(issued.getTime()+termsDays*86400000);}
export type Policy={graceDays:number;autoSuspend:boolean};
// Pure decision used by the dunning job: what should happen to an unpaid invoice.
export function dunningAction(now:Date,dueAt:Date,state:string,policy:Policy):'none'|'mark_past_due'|'suspend'{
 if(state==='paid'||state==='void')return 'none';
 if(now<=dueAt)return 'none';
 const pastGrace=now.getTime()>dueAt.getTime()+policy.graceDays*86400000;
 if(policy.autoSuspend&&pastGrace)return 'suspend';
 return state==='issued'?'mark_past_due':'none';
}
