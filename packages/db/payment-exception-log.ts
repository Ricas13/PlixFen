import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
// Records a payment that was accepted but needs a person to look at it (see payment-exceptions.ts for the repair actions). Safe to call twice for the same payment and kind.
// `code` says exactly which problem this is (several different problems can be recorded for one payment); it defaults to the kind.
export type ExceptionInput={paymentId:string;kind:string;code?:string;payment?:string|null;checkout?:string|null;subscription?:string|null;customer?:string|null;amount:number;expected?:number|null;currency:string;detail:string};
export async function noteException(c:PoolClient,scope:string[],merchantId:string,provider:string,e:ExceptionInput){
 await c.query("INSERT INTO payment_exceptions(organisation_id,seller_id,id,merchant_id,provider,external_payment_id,kind,payment_id,checkout_id,subscription_id,customer_id,amount_minor,expected_minor,currency,detail,code) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT(organisation_id,seller_id,provider,external_payment_id,kind,code) DO NOTHING",[...scope,randomUUID(),merchantId,provider,e.paymentId.slice(0,100),e.kind,e.payment??null,e.checkout??null,e.subscription??null,e.customer??null,e.amount,e.expected??null,e.currency,e.detail.slice(0,300),e.code??e.kind]);
}
