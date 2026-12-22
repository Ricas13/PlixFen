import type {PoolClient} from 'pg';
import {applyCredit,recordCreditApplication,creditBalance,lockCreditAccount} from './customer-credit.ts';
import {handleMembershipRecurring} from './wholesale-recurring.ts';
import {quotePromotion,reservePromotion} from './promotions.ts';
import {settleFundingPurchase,expireFundingPurchase} from './wholesale-purchases.ts';
import {requireCapacity} from './capacity.ts';
import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {parseStripeTestExpiry,parseStripeSettlement,createStripeTestCheckout,verifyStripeTestMerchant} from '../domain/stripe-checkout.ts';
import {reserveCheckoutFunding,finalizeCheckoutFunding} from './checkout-funding.ts';
import {handleStripeRecurringEvent} from './recurring.ts';
import {recordStripeTestRefund} from './refunds.ts';
import {recordStripeDispute} from './disputes.ts';
import {noteException} from './payment-exception-log.ts';
import {applyPaidPlanChange} from './plan-changes.ts';
import {catalogue,build} from './storefront.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
export async function prepareTestCheckout(s:Scope,version:string,server:string,method:'stripe'|'paypal'='stripe',promotionCode=''){
 if(!['stripe','paypal'].includes(method))throw Error('checkout_ineligible');
 if(process.env.REQUIRE_EMAIL_VERIFICATION==='true'&&!(await pool.query('SELECT 1 FROM users WHERE id=$1 AND email_verified_at IS NOT NULL AND email_verified_via IS NOT NULL',[s.userId])).rowCount)throw Error('email_unverified');
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
 const membership=await c.query("SELECT l.customer_id FROM customer_user_links l JOIN memberships m USING(organisation_id,seller_id,user_id) WHERE l.organisation_id=$1 AND l.seller_id=$2 AND l.user_id=$3 AND m.role='customer'",[s.organisationId,s.sellerId,s.userId]);if(!membership.rowCount)throw Error('not_found');
 const data=await catalogue(c,s);
 const product=Object.values(build(s,data)).flat().find(p=>p.id===version&&p.locations.some(l=>l.serverId===server));
 if(!product||product.priceMinor<=0||(product.billing==='recurring'&&(data.reseller||product.durationDays>365)))throw Error('checkout_ineligible');
 await requireCapacity(c,s.organisationId,server,s.sellerId,membership.rows[0].customer_id);
 const merchant=await c.query("SELECT id,external_account_id FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND provider=$3 AND test_mode AND status='verified'",[s.organisationId,s.sellerId,method]);if(merchant.rowCount!==1)throw Error('merchant_not_configured');
 const customer=membership.rows[0].customer_id,id=randomUUID();const trial=product.billing==='one_time'?(await c.query("SELECT sub.id FROM commercial_subscriptions sub JOIN trial_issuances t ON (t.organisation_id,t.seller_id,t.subscription_id)=(sub.organisation_id,sub.seller_id,sub.id) WHERE sub.organisation_id=$1 AND sub.seller_id=$2 AND sub.customer_id=$3 AND sub.version_id=$4 AND sub.server_id=$5 AND sub.state IN ('trial','expired') AND t.converted_at IS NULL FOR UPDATE OF sub",[s.organisationId,s.sellerId,customer,version,server])).rows[0]?.id??null:null;const discount=await quotePromotion(c,s,customer,promotionCode,product.priceMinor,product.currency,'new',product.billing);
 if(product.billing==='recurring'&&(await c.query("SELECT 1 FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND version_id=$4 AND server_id=$5 AND status<>'ended'",[s.organisationId,s.sellerId,customer,version,server])).rowCount)throw Error('checkout_already_pending');
 await c.query("UPDATE checkout_intents SET state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND state='pending' AND expires_at<=now() AND launch_started_at IS NULL AND NOT EXISTS(SELECT 1 FROM checkout_funding f WHERE (f.organisation_id,f.seller_id,f.checkout_id)=(checkout_intents.organisation_id,checkout_intents.seller_id,checkout_intents.id))",[s.organisationId,s.sellerId,customer]);
 // Customer credit (from earlier plan-change value) lowers the payable amount of one-time purchases down to the processor minimum.
 const credit=product.billing==='one_time'?await applyCredit(c,s.organisationId,s.sellerId,customer,product.currency,discount.amount):{amount:discount.amount,credited:0};
 const inserted=await c.query("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,expires_at,billing_mode,original_price_minor,trial_conversion_id) SELECT $1,$2,$3,$4,$5,v.id,$7,v.provider,$8,$9,$10,$11,now()+interval '30 minutes',v.billing,$12,$13 FROM plan_versions v WHERE v.organisation_id=$1 AND v.seller_id=$2 AND v.id=$6 ON CONFLICT(organisation_id,seller_id,customer_id,version_id,server_id) WHERE state='pending' DO NOTHING RETURNING id",[s.organisationId,s.sellerId,id,customer,merchant.rows[0].id,version,server,product.name,credit.amount,product.currency,product.durationDays,product.priceMinor,trial]);
 if(!inserted.rowCount)throw Error('checkout_already_pending');
 await recordCreditApplication(c,s.organisationId,s.sellerId,id,customer,product.currency,credit.credited);await reservePromotion(c,s,id,customer,product.priceMinor,discount);if(data.reseller)await reserveCheckoutFunding(c,s,id,customer,version,server);
 await c.query('COMMIT');return {id,name:product.name,amountMinor:credit.amount,currency:product.currency,account:merchant.rows[0].external_account_id};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function prepareTestExtension(s:Scope,subscription:string,promotionCode='',method:'stripe'|'paypal'='stripe'){
 if(!['stripe','paypal'].includes(method))throw Error('extension_ineligible');
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
 const r=await c.query(`SELECT sub.*,v.name,v.duration_days,v.billing,m.sandbox_only FROM commercial_subscriptions sub
 JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(sub.organisation_id,sub.seller_id,sub.customer_id)
 JOIN memberships mb ON (mb.organisation_id,mb.seller_id,mb.user_id)=(l.organisation_id,l.seller_id,l.user_id)
 JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(sub.organisation_id,sub.seller_id,sub.version_id)
 JOIN media_servers m ON (m.organisation_id,m.id)=(sub.organisation_id,sub.server_id)
 JOIN sellers seller ON (seller.organisation_id,seller.id)=(sub.organisation_id,sub.seller_id)
 WHERE sub.organisation_id=$1 AND sub.seller_id=$2 AND sub.id=$3 AND l.user_id=$4 AND mb.role='customer' AND seller.kind IN ('admin','reseller')
 AND sub.state IN ('paid','expired') AND v.billing='one_time' AND m.sandbox_only AND m.available AND m.stream_limit_verified AND m.last_discovery_at>now()-interval '1 day' AND sub.price_minor>0 AND (EXISTS(SELECT 1 FROM paid_value_intervals i WHERE (i.organisation_id,i.seller_id,i.subscription_id)=(sub.organisation_id,sub.seller_id,sub.id)) OR EXISTS(SELECT 1 FROM manual_grants g WHERE (g.organisation_id,g.seller_id,g.subscription_id)=(sub.organisation_id,sub.seller_id,sub.id) AND g.voided_at IS NULL)) AND NOT EXISTS(SELECT 1 FROM plan_libraries l WHERE (l.organisation_id,l.seller_id,l.version_id)=(sub.organisation_id,sub.seller_id,sub.version_id) AND NOT EXISTS(SELECT 1 FROM library_mappings lm JOIN discovered_libraries d ON (d.organisation_id,d.server_id,d.external_id)=(lm.organisation_id,lm.server_id,lm.external_library_id) WHERE lm.organisation_id=sub.organisation_id AND lm.server_id=sub.server_id AND lm.group_id=l.group_id AND d.present)) FOR UPDATE OF sub`,[s.organisationId,s.sellerId,subscription,s.userId]);
 if(!r.rowCount)throw Error('extension_ineligible');const sub=r.rows[0];const originalPrice=Number(sub.price_minor),discount=await quotePromotion(c,s,sub.customer_id,promotionCode,originalPrice,sub.currency,new Date(sub.period_end).getTime()<=Date.now()?'renewal':'extension','one_time');
 if((await c.query("SELECT 1 FROM migration_executions WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state NOT IN ('completed','rolled_back','recovered')",[s.organisationId,s.sellerId,subscription])).rowCount)throw Error('extension_ineligible');
 if((await c.query("SELECT 1 FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND change_subscription_id=$3 AND state='pending'",[s.organisationId,s.sellerId,subscription])).rowCount)throw Error('change_already_pending');
 const scheduled=await c.query("SELECT 1 FROM scheduled_plan_changes WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state='scheduled'",[s.organisationId,s.sellerId,subscription]);if(scheduled.rowCount)throw Error('scheduled_change_pending');
 await requireCapacity(c,s.organisationId,sub.server_id,s.sellerId,sub.customer_id);
 const merchant=await c.query("SELECT id,external_account_id FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND provider=$3 AND test_mode AND status='verified'",[s.organisationId,s.sellerId,method]);if(merchant.rowCount!==1)throw Error('merchant_not_configured');
 const id=randomUUID();const credit=await applyCredit(c,s.organisationId,s.sellerId,sub.customer_id,sub.currency,discount.amount);
 const inserted=await c.query("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,expires_at,extension_of,original_price_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now()+interval '30 minutes',$13,$14) ON CONFLICT(organisation_id,seller_id,customer_id,version_id,server_id) WHERE state='pending' DO NOTHING RETURNING id",[s.organisationId,s.sellerId,id,sub.customer_id,merchant.rows[0].id,sub.version_id,sub.server_id,sub.provider,sub.name+(new Date(sub.period_end).getTime()<=Date.now()?' — renewal':' — extension'),credit.amount,sub.currency,sub.duration_days,subscription,originalPrice]);
 if(!inserted.rowCount)throw Error('checkout_already_pending');await recordCreditApplication(c,s.organisationId,s.sellerId,id,sub.customer_id,sub.currency,credit.credited);await reservePromotion(c,s,id,sub.customer_id,originalPrice,discount);await reserveCheckoutFunding(c,s,id,sub.customer_id,sub.version_id,sub.server_id);await c.query('COMMIT');return {id,name:sub.name,amountMinor:credit.amount,currency:sub.currency,account:merchant.rows[0].external_account_id};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function openTestCheckout(s:Scope,id:string,config:{key:string;publicOrigin:string},fetcher:typeof fetch=fetch){
 const r=await pool.query("SELECT q.*,m.external_account_id FROM checkout_intents q JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(q.organisation_id,q.seller_id,q.merchant_id) JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(q.organisation_id,q.seller_id,q.customer_id) WHERE q.organisation_id=$1 AND q.seller_id=$2 AND q.id=$3 AND l.user_id=$4 AND q.state='pending' AND q.expires_at>now() AND m.provider='stripe' AND m.test_mode AND m.status='verified'",[s.organisationId,s.sellerId,id,s.userId]);
 if(!r.rowCount)throw Error('checkout_not_found');const q=r.rows[0];
 const marked=await pool.query("UPDATE checkout_intents SET launch_started_at=coalesce(launch_started_at,now()) WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending' AND expires_at>now() RETURNING launch_started_at",[s.organisationId,s.sellerId,id]);if(marked.rowCount!==1)throw Error('checkout_state_conflict');
 // One hour from the first launch: the same value on every retry (the request is idempotent), and never under Stripe's 30-minute minimum while the quote can still be resumed.
 const session=await createStripeTestCheckout({key:config.key,publicOrigin:config.publicOrigin,account:q.external_account_id,checkoutId:id,name:q.name,amountMinor:Number(q.price_minor),currency:q.currency,billing:q.billing_mode,durationDays:q.duration_days,expiresAt:new Date(new Date(marked.rows[0].launch_started_at).getTime()+3600000)},fetcher);
 const update=await pool.query("UPDATE checkout_intents SET external_session_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending' AND (external_session_id IS NULL OR external_session_id=$4)",[s.organisationId,s.sellerId,id,session.id]);if(update.rowCount!==1)throw Error('checkout_state_conflict');return session;
}
// Deliberately sandbox-only. No public handler or live merchant activation.
export async function settleStripeTestWebhook(raw:Buffer,signature:string,secret:string,nowSeconds?:number){
 const membership=await handleMembershipRecurring(raw,signature,secret,nowSeconds);if(membership)return membership;
 const recurring=await handleStripeRecurringEvent(raw,signature,secret,nowSeconds);if(recurring)return recurring;
 const refund=await recordStripeTestRefund(raw,signature,secret,nowSeconds);if(refund)return refund;
 const dispute=await recordStripeDispute(raw,signature,secret,nowSeconds);if(dispute)return dispute;
 const expiry=parseStripeTestExpiry(raw,signature,secret,nowSeconds);
 if(expiry){
 if(await expireFundingPurchase(expiry))return {status:'expired'} as const;
 // Only a signed terminal unpaid event, tied to this merchant and session,
 // can release a launched checkout. Never release a settled purchase.
 const c=await pool.connect();try{await c.query('BEGIN');
 const result=await c.query(`UPDATE checkout_intents q SET state='expired' FROM merchant_accounts m WHERE (m.organisation_id,m.seller_id,m.id)=(q.organisation_id,q.seller_id,q.merchant_id) AND m.provider='stripe' AND m.test_mode AND m.external_account_id=$1 AND q.id=$2 AND q.external_session_id=$3 AND q.state='pending' RETURNING q.organisation_id,q.seller_id,q.id`,[expiry.account,expiry.checkoutId,expiry.sessionId]);
 if(result.rowCount){const q=result.rows[0];await finalizeCheckoutFunding(c,q.organisation_id,q.seller_id,q.id,'release');}
 await c.query('COMMIT');return {status:result.rowCount?'expired':'ignored'} as const;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 }
 const evidence=parseStripeSettlement(raw,signature,secret,nowSeconds);if(!evidence)return {status:'ignored'} as const;
 const funding=await settleFundingPurchase(evidence);if(funding)return funding;
 return settleVerifiedOneTime('stripe',evidence);
}
// Internal boundary: callers must supply evidence from authenticated provider APIs or verified signed events.
// "Accept first, repair later": once a payment is authentic (signature or authenticated readback, and a known merchant) it is ALWAYS recorded and, where the
// customer is known, access is granted. Anything unusual (a different amount, paid after the checkout expired, paid twice, no matching checkout) is stored in
// payment_exceptions for a person to repair, instead of being rejected and left to the processor's retries while the customer waits.
type Evidence={account:string;checkoutId:string;sessionId:string;paymentId:string;eventId:string;kind:string;amountMinor:number;currency:string};
export async function settleVerifiedOneTime(provider:'stripe'|'paypal',evidence:Evidence){
 const c=await pool.connect();try{await c.query('BEGIN');
 const merchants=await c.query("SELECT * FROM merchant_accounts WHERE provider=$2 AND external_account_id=$1 AND test_mode AND status='verified'",[evidence.account,provider]);if(merchants.rowCount!==1)throw Error('merchant_not_configured');
 const m=merchants.rows[0],scope=[m.organisation_id,m.seller_id];
 // Idempotency: the same signed event is processed once.
 const seen=await c.query("SELECT 1 FROM payment_events WHERE organisation_id=$1 AND seller_id=$2 AND provider=$3 AND event_id=$4",[...scope,provider,evidence.eventId]);
 const r=await c.query('SELECT * FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND merchant_id=$4 FOR UPDATE',[...scope,evidence.checkoutId,m.id]);
 const q=r.rows[0];
 // Not matched to any checkout of this merchant (or a different session): the money is real but we do not know whose it is. Record it for a person to assign.
 if(!q||q.billing_mode!=='one_time'||q.external_session_id!==evidence.sessionId){
  await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",[...scope,m.external_account_id,provider,evidence.eventId,evidence.kind]);
  await noteException(c,scope,m.id,provider,{paymentId:evidence.paymentId,kind:'unmatched',checkout:q?.id??null,amount:evidence.amountMinor,currency:evidence.currency,detail:'A payment arrived that does not match any checkout. Give the right customer access, or refund it in '+(provider==='paypal'?'PayPal':'Stripe')+'.'});
  await c.query('COMMIT');return {status:'needs_repair',reason:'unmatched'} as const;}
 const existing=await c.query('SELECT external_payment_id FROM payment_transactions WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3',[...scope,q.id]);
 if(existing.rowCount){
  if(existing.rows[0].external_payment_id===evidence.paymentId){await c.query('COMMIT');return {status:'duplicate',subscriptionId:q.subscription_id} as const;}
  // The same checkout was paid a second time with a different payment: keep the first, flag the second (usually to be refunded).
  await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING",[...scope,m.external_account_id,provider,evidence.eventId,evidence.kind]);
  await noteException(c,scope,m.id,provider,{paymentId:evidence.paymentId,kind:'extra_payment',checkout:q.id,subscription:q.subscription_id,customer:q.customer_id,amount:evidence.amountMinor,currency:evidence.currency,detail:'This checkout was paid twice. The customer already has access from the first payment. Usually refund this one in '+(provider==='paypal'?'PayPal':'Stripe')+', or give them extra days.'});
  await c.query('COMMIT');return {status:'needs_repair',reason:'extra_payment',subscriptionId:q.subscription_id} as const;}
 if(seen.rowCount){await c.query('COMMIT');return {status:'duplicate',subscriptionId:q.subscription_id} as const;}
 const flags:{kind:string;code?:string;detail:string}[]=[];
 const amountOk=Number(q.price_minor)===evidence.amountMinor&&q.currency===evidence.currency;
 if(!amountOk)flags.push({kind:'amount_differs',detail:'Expected '+(Number(q.price_minor)/100).toFixed(2)+' '+q.currency+' but received '+(evidence.amountMinor/100).toFixed(2)+' '+evidence.currency+'. Access was given as for the plan; check whether to top up or refund.'});
 if(q.state!=='pending')flags.push({kind:'paid_after_expiry',detail:'This checkout had already '+(q.state==='expired'?'expired':'been closed')+' when the payment arrived. Access was given anyway.'});
 // Charging the reseller's credit: if the hold was already released (expired checkout) say so instead of failing.
 await c.query('SAVEPOINT funding');try{await finalizeCheckoutFunding(c,m.organisation_id,m.seller_id,q.id,'capture');await c.query('RELEASE SAVEPOINT funding');}
 catch{await c.query('ROLLBACK TO SAVEPOINT funding');flags.push({kind:'needs_review',code:'reseller_credit_not_charged',detail:'The reseller credit for this sale could not be charged automatically (the hold had been released). Adjust their credit by hand if needed.'});}
 const payment=randomUUID(),job=randomUUID();let sub=q.extension_of??q.change_subscription_id??q.trial_conversion_id??randomUUID();
 const event=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,$6,$4,$5) ON CONFLICT DO NOTHING RETURNING event_id",[...scope,m.external_account_id,evidence.eventId,evidence.kind,provider]);if(!event.rowCount){await c.query('COMMIT');return {status:'duplicate',subscriptionId:q.subscription_id} as const;}
 // The money actually received is what is recorded (even when it differs from the quote).
 await c.query('INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...scope,payment,m.id,q.id,evidence.paymentId,evidence.amountMinor,evidence.currency]);
 const paid=evidence.amountMinor>0?evidence.amountMinor:Number(q.price_minor);
 // `term` replaces the plan's normal length and price (see the upgrade fallback below).
 const newSubscription=async(id:string,term?:{seconds:number;priceMinor:number})=>{
  await c.query("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,'paid',now(),now()+make_interval(secs=>$8),$9,$10)",[...scope,id,q.customer_id,q.version_id,q.provider,q.server_id,term?.seconds??Number(q.duration_days)*86400,term?.priceMinor??q.original_price_minor??q.price_minor,q.currency]);
  await c.query('INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) SELECT $1,$2,$3,id,$4,period_start,period_end,$6,$7 FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$5',[...scope,randomUUID(),payment,id,paid,evidence.currency]);};
 // A trial conversion, extension or plan change whose target changed meanwhile falls back to a fresh subscription (the customer paid, so they get their plan).
 const special=Boolean(q.trial_conversion_id||q.change_subscription_id||q.extension_of);
 if(special){
  await c.query('SAVEPOINT special');
  try{
   if(q.trial_conversion_id){
    const trial=await c.query("UPDATE trial_issuances SET converted_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND customer_id=$4 AND converted_at IS NULL RETURNING subscription_id",[...scope,sub,q.customer_id]);if(!trial.rowCount)throw Error('fallback');
    const changed=await c.query("UPDATE commercial_subscriptions SET state='paid',period_start=now(),period_end=now()+($4::integer*interval '1 day'),price_minor=$5 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND version_id=$6 AND server_id=$7 AND customer_id=$8 AND currency=$9 AND state IN ('trial','expired') RETURNING period_start,period_end",[...scope,sub,q.duration_days,q.original_price_minor??q.price_minor,q.version_id,q.server_id,q.customer_id,q.currency]);if(!changed.rowCount)throw Error('fallback');
    await c.query('INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[...scope,randomUUID(),sub,payment,changed.rows[0].period_start,changed.rows[0].period_end,paid,evidence.currency]);
   }else if(q.change_subscription_id){await applyPaidPlanChange(c,q,payment);}
   else{
    const current=await c.query("SELECT * FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE",[...scope,sub]);const ex=current.rows[0];
    if(!ex||!['paid','expired'].includes(ex.state)||ex.customer_id!==q.customer_id||ex.version_id!==q.version_id||ex.server_id!==q.server_id||ex.currency!==q.currency)throw Error('fallback');
    const extended=await c.query("UPDATE commercial_subscriptions SET state='paid',period_end=greatest(period_end,now())+($4::integer*interval '1 day') WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 RETURNING period_end",[...scope,sub,q.duration_days]);
    await c.query("INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,$6::timestamptz-($7::integer*interval '1 day'),$6,$8,$9)",[...scope,randomUUID(),sub,payment,extended.rows[0].period_end,q.duration_days,paid,evidence.currency]);
   }
   await c.query('RELEASE SAVEPOINT special');
  }catch{
   await c.query('ROLLBACK TO SAVEPOINT special');sub=randomUUID();
   // An upgrade only charged the difference for the time that was left, so it buys the new plan for the time that money is worth (at least an hour), never a whole period,
   // and the plan's real price is what later renewals use.
   const full=q.change_kind==='upgrade'?Number(q.change_snapshot?.fullPriceMinor):0,whole=Number(q.duration_days)*86400;
   await newSubscription(sub,full>0?{seconds:Math.min(whole,Math.max(3600,Math.floor(whole*paid/full))),priceMinor:full}:undefined);
   flags.push({kind:'needs_review',code:'operation_not_applied',detail:full>0?'This paid for an upgrade, but the plan had changed or ended in the meantime. The customer was given the new plan for as long as the money covers; check whether to extend it or refund.':'This was meant to '+(q.trial_conversion_id?'convert a trial':q.change_subscription_id?'change a plan':'extend a plan')+' but that changed in the meantime, so a new plan was started instead. Check the customer has the right plan.'});
  }
 }else await newSubscription(sub);
 // A checkout that used customer credit makes that use final here. Credit operations for this customer are serialised, and the balance is checked after EVERY settlement that
 // used credit (not only ones already marked expired: a checkout past its expiry time but not yet closed by the worker has also released its credit). Accept the payment, flag the overspend.
 const creditUsed=q.customer_id?(await c.query('SELECT currency FROM customer_credit_applications WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3 LIMIT 1',[...scope,q.id])).rows[0]:undefined;
 if(creditUsed)await lockCreditAccount(c,m.organisation_id,m.seller_id,q.customer_id,creditUsed.currency);
 await c.query("UPDATE checkout_intents SET state='settled',subscription_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,q.id,sub]);
 if(creditUsed){const bal=await creditBalance(c,m.organisation_id,m.seller_id,q.customer_id,creditUsed.currency);if(bal<0n)flags.push({kind:'needs_review',code:'credit_overdrawn',detail:'The customer\'s credit was used twice: this payment used credit that had been given back and spent again. Their credit is now '+(Number(bal)/100).toFixed(2)+' '+creditUsed.currency+'. Decide whether to charge the difference or write it off.'});}
 for(const f of flags)await noteException(c,scope,m.id,provider,{paymentId:evidence.paymentId,kind:f.kind,code:f.code,payment,checkout:q.id,subscription:sub,customer:q.customer_id,amount:evidence.amountMinor,expected:Number(q.price_minor),currency:evidence.currency,detail:f.detail});
 await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[...scope,job,'sandbox-payment:'+payment,JSON.stringify({subscriptionId:sub,testMode:true})]);
 await c.query('COMMIT');return {status:'settled',subscriptionId:sub,flagged:flags.length} as const;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}

export async function configureStripeTestMerchant(scope:Scope,account:string,key:string,fetcher:typeof fetch=fetch){
 const verified=await verifyStripeTestMerchant(key,account,fetcher);const c=await pool.connect();try{await c.query('BEGIN');
 const actor=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[scope.organisationId,scope.sellerId,scope.userId]);if(!actor.rowCount)throw Error('merchant_not_verified');
 const current=await c.query("SELECT id,external_account_id FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND provider='stripe' AND test_mode FOR UPDATE",[scope.organisationId,scope.sellerId]);
 if(current.rowCount&&current.rows[0].external_account_id!==verified.id)throw Error('merchant_conflict');
 const id=current.rows[0]?.id??randomUUID();
 const r=await c.query("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified') ON CONFLICT(provider,external_account_id,test_mode) DO UPDATE SET status='verified' WHERE merchant_accounts.organisation_id=excluded.organisation_id AND merchant_accounts.seller_id=excluded.seller_id RETURNING id",[scope.organisationId,scope.sellerId,id,verified.id]);if(!r.rowCount)throw Error('merchant_conflict');
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'merchant.test_verified',$4)",[scope.organisationId,randomUUID(),scope.userId,JSON.stringify({merchantId:id})]);await c.query('COMMIT');return id;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

export async function customerPendingCheckouts(s:Scope){
 const r=await pool.query(`SELECT q.id,q.name,q.price_minor,q.currency,q.expires_at,q.launch_started_at,q.external_session_id,m.provider AS payment_method,q.billing_mode FROM checkout_intents q JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(q.organisation_id,q.seller_id,q.merchant_id) JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(q.organisation_id,q.seller_id,q.customer_id) WHERE q.organisation_id=$1 AND q.seller_id=$2 AND l.user_id=$3 AND q.state='pending' ORDER BY q.expires_at LIMIT 50`,[s.organisationId,s.sellerId,s.userId]);
 return r.rows.map(x=>({id:String(x.id),name:String(x.name),amountMinor:Number(x.price_minor),currency:String(x.currency),canResume:new Date(x.expires_at).getTime()>Date.now(),launched:Boolean(x.launch_started_at),method:String(x.payment_method),billing:String(x.billing_mode),externalId:x.external_session_id?String(x.external_session_id):null}));
}
export async function cancelUnlaunchedCheckout(s:Scope,id:string){
 const c=await pool.connect();try{await c.query('BEGIN');const r=await c.query(`UPDATE checkout_intents q SET state='expired' FROM customer_user_links l WHERE (q.organisation_id,q.seller_id,q.customer_id)=(l.organisation_id,l.seller_id,l.customer_id) AND q.organisation_id=$1 AND q.seller_id=$2 AND l.user_id=$3 AND q.id=$4 AND q.state='pending' AND q.launch_started_at IS NULL`,[s.organisationId,s.sellerId,s.userId,id]);
 if(!r.rowCount)throw Error('checkout_not_cancellable');await finalizeCheckoutFunding(c,s.organisationId,s.sellerId,id,'release');await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
