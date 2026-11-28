import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {parseStripeTestRefund} from '../domain/stripe-checkout.ts';
export async function recordStripeTestRefund(raw:Buffer,signature:string,secret:string,nowSeconds?:number){
 const evidence=parseStripeTestRefund(raw,signature,secret,nowSeconds);if(!evidence)return null;
 const c=await pool.connect();try{await c.query('BEGIN');
 const m=await c.query("SELECT organisation_id,seller_id,id FROM merchant_accounts WHERE provider='stripe' AND external_account_id=$1 AND test_mode",[evidence.account]);if(m.rowCount!==1)throw Error('merchant_not_configured');
 const merchant=m.rows[0],scope=[merchant.organisation_id,merchant.seller_id];
 const p=await c.query("SELECT p.id,p.amount_minor,p.currency,q.subscription_id FROM payment_transactions p JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.id)=(p.organisation_id,p.seller_id,p.checkout_id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND p.merchant_id=$3 AND p.external_payment_id=$4 AND q.state='settled' FOR UPDATE OF p",[...scope,merchant.id,evidence.paymentId]);
 if(!p.rowCount)throw Error('refund_payment_not_found');const payment=p.rows[0];
 if(Number(payment.amount_minor)!==evidence.amountMinor||payment.currency!==evidence.currency)throw Error('settlement_mismatch');
 // Serialize with subscription changes. A late or duplicate cumulative event
 // must never reduce the amount already refunded.
 await c.query('SELECT id FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[...scope,payment.subscription_id]);
 const prior=await c.query('SELECT * FROM payment_refund_totals WHERE organisation_id=$1 AND seller_id=$2 AND payment_id=$3 FOR UPDATE',[...scope,payment.id]);
 if(prior.rowCount&&prior.rows[0].external_charge_id!==evidence.chargeId)throw Error('refund_conflict');
 const event=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,'stripe',$4,'charge.refunded') ON CONFLICT DO NOTHING RETURNING event_id",[...scope,evidence.account,evidence.eventId]);
 if(!event.rowCount||Number(prior.rows[0]?.refunded_minor??0)>=evidence.refundedMinor){await c.query('COMMIT');return {status:'refund_duplicate'} as const;}
 await c.query("INSERT INTO payment_refund_totals(organisation_id,seller_id,payment_id,external_charge_id,refunded_minor) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organisation_id,seller_id,payment_id) DO UPDATE SET refunded_minor=excluded.refunded_minor,updated_at=now()",[...scope,payment.id,evidence.chargeId,evidence.refundedMinor]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,NULL,'payment.refund_review',$3)",[scope[0],randomUUID(),JSON.stringify({sellerId:scope[1],paymentId:payment.id,subscriptionId:payment.subscription_id,refundedMinor:evidence.refundedMinor})]);
 await c.query('COMMIT');return {status:'refund_recorded'} as const;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function sellerPaymentHistory(org:string,seller:string){
 const r=await pool.query(`SELECT q.name,p.currency,p.amount_minor,p.settled_at,coalesce(r.refunded_minor,0) AS refunded_minor FROM payment_transactions p JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.id)=(p.organisation_id,p.seller_id,p.checkout_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.seller_id,p.merchant_id) LEFT JOIN payment_refund_totals r ON (r.organisation_id,r.seller_id,r.payment_id)=(p.organisation_id,p.seller_id,p.id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND m.test_mode ORDER BY p.settled_at DESC LIMIT 100`,[org,seller]);
 return r.rows.map(x=>({name:String(x.name),currency:String(x.currency),amountMinor:Number(x.amount_minor),refundedMinor:Number(x.refunded_minor),date:new Date(x.settled_at).toISOString().slice(0,10)}));
}
