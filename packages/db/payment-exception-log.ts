import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
// Records a payment that was accepted but needs a person to look at it (see payment-exceptions.ts for the repair actions). Safe to call twice for the same payment and kind.
// `code` says exactly which problem this is (several different problems can be recorded for one payment); it defaults to the kind.
export type ExceptionInput={paymentId:string;kind:string;code?:string;payment?:string|null;checkout?:string|null;subscription?:string|null;customer?:string|null;amount:number;expected?:number|null;currency:string;detail:string};
export async function noteException(c:PoolClient,scope:string[],merchantId:string,provider:string,e:ExceptionInput){
 await c.query("INSERT INTO payment_exceptions(organisation_id,seller_id,id,merchant_id,provider,external_payment_id,kind,payment_id,checkout_id,subscription_id,customer_id,amount_minor,expected_minor,currency,detail,code) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT(organisation_id,seller_id,provider,external_payment_id,kind,code) DO NOTHING",[...scope,randomUUID(),merchantId,provider,e.paymentId.slice(0,100),e.kind,e.payment??null,e.checkout??null,e.subscription??null,e.customer??null,e.amount,e.expected??null,e.currency,e.detail.slice(0,300),e.code??e.kind]);
}

// The processor says a payment waiting for repair was refunded. Fully refunded: the item is closed. Partly: it stays open with a note. Returns null when there is no such item.
export async function closeRefundedException(c:PoolClient,scope:string[],provider:string,paymentId:string,refundedMinor:number){
 const rows=(await c.query("SELECT id,amount_minor FROM payment_exceptions WHERE organisation_id=$1 AND seller_id=$2 AND provider=$3 AND external_payment_id=$4 AND payment_id IS NULL FOR UPDATE",[scope[0],scope[1],provider,paymentId])).rows;if(!rows.length)return null;
 const full=rows.every(r=>Number(r.amount_minor)<=refundedMinor);
 if(full){const done=await c.query("UPDATE payment_exceptions SET state='resolved',resolved_at=now(),resolution='Refunded at the payment processor' WHERE organisation_id=$1 AND seller_id=$2 AND id=ANY($3::uuid[]) AND state='open' RETURNING id",[scope[0],scope[1],rows.map(r=>r.id)]);
  for(const r of done.rows)await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,NULL,'payment.exception_refunded',$3)",[scope[0],randomUUID(),JSON.stringify({sellerId:scope[1],exceptionId:r.id,refundedMinor})]);return 'exception_refunded' as const;}
 await c.query("UPDATE payment_exceptions SET detail=left(regexp_replace(detail,' Refunded so far: [0-9.]+\\.$','')||$4,300) WHERE organisation_id=$1 AND seller_id=$2 AND id=ANY($3::uuid[]) AND state='open'",[scope[0],scope[1],rows.map(r=>r.id),' Refunded so far: '+(refundedMinor/100).toFixed(2)+'.']);
 return 'exception_refund_partial' as const;
}
