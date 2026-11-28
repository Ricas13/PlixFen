import {verifyStripeSignature} from './stripe-checkout.ts';
const id=(v:unknown,prefix:string)=>{if(typeof v!=='string'||!v.startsWith(prefix)||!(/^[A-Za-z0-9_]+$/.test(v)))throw Error('invalid_stripe_event');return v;};
const uuid=(v:unknown)=>{if(typeof v!=='string'||!(/^[a-f0-9-]{36}$/i.test(v)))throw Error('invalid_stripe_event');return v;};
function integer(v:unknown){if(!Number.isSafeInteger(v)||Number(v)<=0)throw Error('invalid_stripe_event');return Number(v);}
export function parseRecurringEvent(raw:Buffer,signature:string,secret:string,nowSeconds?:number){
 verifyStripeSignature(raw,signature,secret,nowSeconds);const event=JSON.parse(raw.toString('utf8'));if(event.livemode!==false)throw Error('live_payments_disabled');
 const o=event.data?.object;
 if(event.type==='checkout.session.completed'&&o?.mode==='subscription'){
 if(o.livemode!==false||o.status!=='complete')throw Error('invalid_stripe_event');
 return {kind:'bind' as const,eventId:id(event.id,'evt_'),account:id(event.account,'acct_'),checkoutId:uuid(o.metadata?.plixfen_checkout),sessionId:id(o.id,'cs_test_'),externalSubscriptionId:id(o.subscription,'sub_')};
 }
 if(event.type==='invoice.paid'&&o?.subscription&&o.subscription_details?.metadata?.plixfen_checkout){
 if(o.livemode!==false||o.status!=='paid'||o.paid!==true||o.paid_out_of_band!==false||o.lines?.has_more!==false||!Array.isArray(o.lines?.data)||o.lines.data.length!==1||!['subscription_create','subscription_cycle'].includes(o.billing_reason))throw Error('invalid_stripe_event');
 const line=o.lines.data[0];if(line.type!=='subscription'||line.proration!==false||line.quantity!==1||line.subscription!==o.subscription||line.amount!==o.amount_paid||o.amount_due!==o.amount_paid||line.currency!==o.currency)throw Error('invalid_stripe_event');
 const start=integer(line.period?.start),end=integer(line.period?.end);if(end<=start||!['gbp','usd','eur'].includes(o.currency))throw Error('invalid_stripe_event');
 return {kind:'invoice' as const,eventId:id(event.id,'evt_'),account:id(event.account,'acct_'),externalSubscriptionId:id(o.subscription,'sub_'),checkoutId:uuid(o.subscription_details?.metadata?.plixfen_checkout),invoiceId:id(o.id,'in_'),paymentId:id(o.payment_intent,'pi_'),amountMinor:integer(o.amount_paid),currency:String(o.currency).toUpperCase(),start,end};
 }
 if(event.type==='invoice.payment_failed'&&o?.subscription&&o.subscription_details?.metadata?.plixfen_checkout){if(o.livemode!==false||o.paid===true)throw Error('invalid_stripe_event');return {kind:'failed' as const,eventId:id(event.id,'evt_'),account:id(event.account,'acct_'),externalSubscriptionId:id(o.subscription,'sub_'),checkoutId:uuid(o.subscription_details.metadata.plixfen_checkout),invoiceId:id(o.id,'in_')};}
 if(event.type==='customer.subscription.deleted'&&o?.metadata?.plixfen_checkout){
 if(o.livemode!==false||o.status!=='canceled')throw Error('invalid_stripe_event');
 return {kind:'ended' as const,eventId:id(event.id,'evt_'),account:id(event.account,'acct_'),checkoutId:uuid(o.metadata.plixfen_checkout),externalSubscriptionId:id(o.id,'sub_')};
 }
 return null;
}
export async function cancelStripeRecurring(key:string,account:string,subscription:string,fetcher:typeof fetch=fetch){
 if(!/^(sk|rk)_test_/.test(key)||!/^acct_[A-Za-z0-9]+$/.test(account)||!/^sub_[A-Za-z0-9]+$/.test(subscription))throw Error('recurring_cancellation_failed');
 const r=await fetcher('https://api.stripe.com/v1/subscriptions/'+subscription,{method:'POST',headers:{Authorization:'Bearer '+key,'Stripe-Account':account,'Stripe-Version':'2024-10-28.acacia','Idempotency-Key':'plixfen-cancel-'+subscription,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({cancel_at_period_end:'true'}),redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('recurring_cancellation_failed');const data=await r.json();if(data.id!==subscription||data.livemode!==false||data.cancel_at_period_end!==true)throw Error('recurring_cancellation_failed');
}
