import {recordWholesaleRefund} from './wholesale-refunds.ts';
import {closeRefundedException} from './payment-exception-log.ts';
import {submitStripeTestRefund,verifyStripeTestRefund,findStripeTestRefund} from '../domain/stripe-refunds.ts';
import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {parseStripeTestRefund} from '../domain/stripe-checkout.ts';
export async function recordStripeTestRefund(raw:Buffer,signature:string,secret:string,nowSeconds?:number){
 const evidence=parseStripeTestRefund(raw,signature,secret,nowSeconds);if(!evidence)return null;
 const c=await pool.connect();try{await c.query('BEGIN');
 const m=await c.query("SELECT organisation_id,seller_id,id FROM merchant_accounts WHERE provider='stripe' AND external_account_id=$1 AND test_mode",[evidence.account]);if(m.rowCount!==1){await c.query('COMMIT');return {status:'ignored'} as const;}
 const merchant=m.rows[0],scope=[merchant.organisation_id,merchant.seller_id];
 const p=await c.query("SELECT p.id,p.amount_minor,p.currency,q.subscription_id FROM payment_transactions p JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.id)=(p.organisation_id,p.seller_id,p.checkout_id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND p.merchant_id=$3 AND p.external_payment_id=$4 AND q.state='settled' FOR UPDATE OF p",[...scope,merchant.id,evidence.paymentId]);
 if(!p.rowCount){
 // Wholesale funding (credit packs and membership invoices) is paid by resellers to the administrator's merchant account.
 const w=await c.query("SELECT f.* FROM reseller_funding_purchases f WHERE f.organisation_id=$1 AND f.merchant_seller_id=$2 AND f.merchant_id=$3 AND f.state='settled' AND (f.external_payment_id=$4 OR EXISTS(SELECT 1 FROM reseller_membership_receipts r WHERE r.checkout_id=f.id AND r.external_payment_id=$4)) FOR UPDATE",[...scope,merchant.id,evidence.paymentId]);
 if(!w.rowCount){
  // A payment we accepted but could not use (nobody matched it, or the same checkout was paid twice): refunding it at the processor is the repair, so close the item here.
  const closed=await closeRefundedException(c,scope,'stripe',evidence.paymentId,evidence.refundedMinor);if(closed){await c.query('COMMIT');return {status:closed} as const;}
  // Ours, but the payment has not been recorded yet: let Stripe send it again. Anything else is a sale the seller made outside PlixFen.
  if(evidence.ours)throw Error('refund_payment_not_found');await c.query('COMMIT');return {status:'ignored'} as const;}
 const purchase=w.rows[0];
 const event=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,'stripe',$4,'charge.refunded') ON CONFLICT DO NOTHING RETURNING event_id",[...scope,evidence.account,evidence.eventId]);
 if(!event.rowCount){await c.query('COMMIT');return {status:'refund_duplicate'} as const;}
 if(evidence.currency!==purchase.currency||evidence.refundedMinor>Number(purchase.price_minor))throw Error('settlement_mismatch');
 const outcome=await recordWholesaleRefund(c,purchase,BigInt(evidence.refundedMinor));await c.query('COMMIT');return {status:outcome.status==='duplicate'?'refund_duplicate':'wholesale_refund_recorded'} as const;
 }
 const payment=p.rows[0];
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
 const r=await pool.query(`SELECT q.name,p.id,m.provider,p.currency,p.amount_minor,p.settled_at,coalesce(r.refunded_minor,0) AS refunded_minor,EXISTS(SELECT 1 FROM retail_refund_requests z WHERE (z.organisation_id,z.seller_id,z.payment_id)=(p.organisation_id,p.seller_id,p.id) AND z.state NOT IN ('confirmed','failed')) AS refund_pending FROM payment_transactions p JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.id)=(p.organisation_id,p.seller_id,p.checkout_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.seller_id,p.merchant_id) LEFT JOIN payment_refund_totals r ON (r.organisation_id,r.seller_id,r.payment_id)=(p.organisation_id,p.seller_id,p.id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND m.test_mode ORDER BY p.settled_at DESC LIMIT 100`,[org,seller]);
 return r.rows.map(x=>({id:String(x.id),provider:String(x.provider),refundPending:Boolean(x.refund_pending),name:String(x.name),currency:String(x.currency),amountMinor:Number(x.amount_minor),refundedMinor:Number(x.refunded_minor),date:new Date(x.settled_at).toISOString().slice(0,10)}));
}

type Actor={organisationId:string;sellerId:string;userId:string};
export async function requestRetailRefund(a:Actor,paymentId:string,amount:number,key:string,fetcher:typeof fetch=fetch){
 if(process.env.ENABLE_STRIPE_TEST_CHECKOUT!=='true'||!Number.isSafeInteger(amount)||amount<1||!(/^(sk|rk)_test_/).test(key))throw Error('invalid_refund_request');
 const scope=[a.organisationId,a.sellerId],id=randomUUID();const c=await pool.connect();let payment:any;try{await c.query('BEGIN');
 if(!(await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[...scope,a.userId])).rowCount)throw Error('forbidden');
 const p=await c.query("SELECT p.*,m.external_account_id,coalesce(r.refunded_minor,0) AS refunded FROM payment_transactions p JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.seller_id,p.merchant_id) LEFT JOIN payment_refund_totals r ON (r.organisation_id,r.seller_id,r.payment_id)=(p.organisation_id,p.seller_id,p.id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND p.id=$3 AND m.provider='stripe' AND m.test_mode AND m.status='verified' FOR UPDATE OF p",[...scope,paymentId]);payment=p.rows[0];
 if(!payment||BigInt(amount)>BigInt(payment.amount_minor)-BigInt(payment.refunded))throw Error('invalid_refund_request');
 const inserted=await c.query("INSERT INTO retail_refund_requests(organisation_id,seller_id,id,payment_id,requested_minor,prior_refunded_minor,requested_by,state) VALUES($1,$2,$3,$4,$5,$6,$7,'submitting') ON CONFLICT DO NOTHING RETURNING id",[...scope,id,paymentId,amount,payment.refunded,a.userId]);if(!inserted.rowCount)throw Error('refund_already_pending');
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'payment.refund_requested',$4)",[scope[0],randomUUID(),a.userId,JSON.stringify({paymentId,amount,requestId:id})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 // A network timeout must not silently trigger another refund. Leave the
 // durable request blocked for operator review and signed reconciliation.
 try{const external=await submitStripeTestRefund({key,account:payment.external_account_id,paymentId:payment.external_payment_id,amount,requestId:id},fetcher);
 await pool.query("UPDATE retail_refund_requests SET external_refund_id=$4,state=CASE WHEN state='confirmed' THEN state ELSE 'submitted' END,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,id,external]);return id;
 }catch{await pool.query("UPDATE retail_refund_requests SET state='needs_review',updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='submitting'",[...scope,id]);throw Error('refund_requires_review');}
}

export async function verifyRetailRefund(a:Actor,paymentId:string,key:string,fetcher:typeof fetch=fetch){
 if(process.env.ENABLE_STRIPE_TEST_CHECKOUT!=='true')throw Error('forbidden');
 const args=[a.organisationId,a.sellerId,a.userId,paymentId];
 const query=await pool.query("SELECT r.*,p.external_payment_id,m.external_account_id FROM retail_refund_requests r JOIN memberships u ON (u.organisation_id,u.seller_id)=(r.organisation_id,r.seller_id) JOIN payment_transactions p ON (p.organisation_id,p.seller_id,p.id)=(r.organisation_id,r.seller_id,r.payment_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.seller_id,p.merchant_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND u.user_id=$3 AND u.role IN ('admin','reseller') AND r.payment_id=$4 AND r.state IN ('submitting','submitted','needs_review') AND m.provider='stripe' AND m.test_mode",args);
 const r=query.rows[0];if(!r)throw Error('refund_requires_review');
 if(!r.external_refund_id){
  // We never heard back. Ask Stripe whether it has a refund carrying our request id.
  const found=await findStripeTestRefund({key,account:r.external_account_id,paymentId:r.external_payment_id,requestId:r.id},fetcher);
  if(found){await pool.query("UPDATE retail_refund_requests SET external_refund_id=$4,state='submitted',updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND external_refund_id IS NULL",[a.organisationId,a.sellerId,r.id,found]);r.external_refund_id=found;}
  else{
   // Stripe has no such refund. An hour is far longer than any request stays in flight, so after that it is safe to say it was never made and free the payment.
   const closed=await pool.query("UPDATE retail_refund_requests SET state='failed',updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND external_refund_id IS NULL AND created_at<now()-interval '1 hour' RETURNING id",[a.organisationId,a.sellerId,r.id]);
   throw Error(closed.rowCount?'refund_not_sent':'refund_requires_review');
  }
 }
 await verifyStripeTestRefund({key,account:r.external_account_id,paymentId:r.external_payment_id,refundId:r.external_refund_id,amount:Number(r.requested_minor),requestId:r.id},fetcher);
 // A matching individual provider refund and cumulative signed charge evidence
 // are both required. An unrelated manual refund cannot confirm this request.
 const result=await pool.query("UPDATE retail_refund_requests r SET state='confirmed',updated_at=now() FROM payment_refund_totals t WHERE (r.organisation_id,r.seller_id,r.payment_id)=(t.organisation_id,t.seller_id,t.payment_id) AND r.organisation_id=$1 AND r.seller_id=$2 AND r.id=$3 AND r.external_refund_id=$4 AND r.state IN ('submitted','needs_review') AND t.refunded_minor>=r.prior_refunded_minor+r.requested_minor",[a.organisationId,a.sellerId,r.id,r.external_refund_id]);if(!result.rowCount)throw Error('refund_requires_review');
 return r.id;
}
