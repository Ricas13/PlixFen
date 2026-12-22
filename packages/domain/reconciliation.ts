// Pure comparison of internal payment records with processor records.
export type Internal={externalId:string;amountMinor:number;currency:string;refundedMinor:number};
export type Processor={externalId:string;amountMinor:number;currency:string;refundedMinor:number;succeeded:boolean;ours?:boolean}; // ours:false = taken by something else on the same processor account
export type Finding={kind:'missing_internal'|'missing_at_processor'|'amount_mismatch'|'refund_mismatch'|'status_mismatch';externalId:string;expected?:number;actual?:number;currency?:string;detail:string};
// `complete` states that the processor listing covers the whole window (so absence at the processor is meaningful).
export function compareRecords(internal:Internal[],processor:Processor[],complete:boolean):Finding[]{
 const out:Finding[]=[];const p=new Map(processor.map(x=>[x.externalId,x]));const i=new Map(internal.map(x=>[x.externalId,x]));
 for(const x of internal){const y=p.get(x.externalId);
  if(!y){if(complete)out.push({kind:'missing_at_processor',externalId:x.externalId,expected:x.amountMinor,currency:x.currency,detail:'Settled internally but not found at the processor'});continue;}
  if(!y.succeeded){out.push({kind:'status_mismatch',externalId:x.externalId,expected:x.amountMinor,actual:0,currency:x.currency,detail:'Processor reports the payment as not succeeded'});continue;}
  if(y.amountMinor!==x.amountMinor||y.currency!==x.currency)out.push({kind:'amount_mismatch',externalId:x.externalId,expected:x.amountMinor,actual:y.amountMinor,currency:y.currency,detail:'Amount or currency differs from the processor'});
  if(y.refundedMinor!==x.refundedMinor)out.push({kind:'refund_mismatch',externalId:x.externalId,expected:x.refundedMinor,actual:y.refundedMinor,currency:y.currency,detail:'Refunded total differs from the processor (missing or delayed refund event)'});
 }
 for(const y of processor)if(y.succeeded&&y.ours!==false&&!i.has(y.externalId))out.push({kind:'missing_internal',externalId:y.externalId,actual:y.amountMinor,currency:y.currency,detail:'Succeeded at the processor but no internal settlement (missing webhook or foreign payment)'});
 return out;
}
