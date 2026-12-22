import {isSupportedCurrency} from './currency.ts';
import {verifyStripeSignature,createdByPlixFen} from './stripe-checkout.ts';
const id=(v:unknown,prefix:string)=>{if(typeof v!=='string'||!v.startsWith(prefix)||!(/^[A-Za-z0-9_]+$/.test(v)))throw Error('invalid_stripe_event');return v;};
const uuid=(v:unknown)=>{if(typeof v!=='string'||!(/^[a-f0-9-]{36}$/i.test(v)))throw Error('invalid_stripe_event');return v;};
function integer(v:unknown){if(!Number.isSafeInteger(v)||Number(v)<=0)throw Error('invalid_stripe_event');return Number(v);}
export function parseRecurringEvent(raw:Buffer,signature:string,secret:string,nowSeconds?:number){
 verifyStripeSignature(raw,signature,secret,nowSeconds);const event=JSON.parse(raw.toString('utf8'));if(event.livemode!==false)throw Error('live_payments_disabled');
 const o=event.data?.object;
 if(event.type==='checkout.session.completed'&&o?.mode==='subscription'&&createdByPlixFen(o)){
 if(o.livemode!==false||o.status!=='complete')throw Error('invalid_stripe_event');
 return {kind:'bind' as const,eventId:id(event.id,'evt_'),account:id(event.account,'acct_'),checkoutId:uuid(o.metadata?.plixfen_checkout),sessionId:id(o.id,'cs_test_'),externalSubscriptionId:id(o.subscription,'sub_')};
 }
 if(event.type==='invoice.paid'&&o?.subscription&&o.subscription_details?.metadata?.plixfen_checkout){
 if(o.livemode!==false||o.status!=='paid'||o.paid!==true||o.paid_out_of_band!==false||o.lines?.has_more!==false||!Array.isArray(o.lines?.data)||o.lines.data.length!==1||!['subscription_create','subscription_cycle'].includes(o.billing_reason))throw Error('invalid_stripe_event');
 const line=o.lines.data[0];if(line.type!=='subscription'||line.proration!==false||line.quantity!==1||line.subscription!==o.subscription||line.amount!==o.amount_paid||o.amount_due!==o.amount_paid||line.currency!==o.currency)throw Error('invalid_stripe_event');
 const start=integer(line.period?.start),end=integer(line.period?.end);if(end<=start||!isSupportedCurrency(String(o.currency).toUpperCase()))throw Error('invalid_stripe_event');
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
// Restores a subscription previously set to cancel at period end (customer changed their mind).
export async function restoreStripeRecurring(key:string,account:string,subscription:string,fetcher:typeof fetch=fetch){
 if(!/^(sk|rk)_test_/.test(key)||!/^acct_[A-Za-z0-9]+$/.test(account)||!/^sub_[A-Za-z0-9]+$/.test(subscription))throw Error('recurring_restore_failed');
 const r=await fetcher('https://api.stripe.com/v1/subscriptions/'+subscription,{method:'POST',headers:{Authorization:'Bearer '+key,'Stripe-Account':account,'Stripe-Version':'2024-10-28.acacia','Idempotency-Key':'plixfen-restore-'+subscription+'-'+Date.now().toString(36),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({cancel_at_period_end:'false'}),redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('recurring_restore_failed');const d=await r.json();
 if(d.id!==subscription||d.livemode!==false||d.cancel_at_period_end!==false||!['active','trialing','past_due'].includes(d.status))throw Error('recurring_restore_failed');
}
// Secure hosted payment-method management. Card data never touches PlixFen: the customer is sent to
// a Stripe-hosted Billing Portal session created for the customer who owns this subscription.
export async function createStripePortalSession(key:string,account:string,subscription:string,returnUrl:string,fetcher:typeof fetch=fetch){
 if(!/^(sk|rk)_test_/.test(key)||!/^acct_[A-Za-z0-9]+$/.test(account)||!/^sub_[A-Za-z0-9]+$/.test(subscription))throw Error('portal_unavailable');
 const ret=new URL(returnUrl);if(ret.protocol!=='https:'||ret.username||ret.password)throw Error('portal_unavailable');
 const headers={Authorization:'Bearer '+key,'Stripe-Account':account,'Stripe-Version':'2024-10-28.acacia'};
 const s=await fetcher('https://api.stripe.com/v1/subscriptions/'+subscription,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});if(!s.ok)throw Error('portal_unavailable');
 const sub=await s.json();if(sub.id!==subscription||sub.livemode!==false||!/^cus_[A-Za-z0-9]+$/.test(sub.customer??''))throw Error('portal_unavailable');
 const p=await fetcher('https://api.stripe.com/v1/billing_portal/sessions',{method:'POST',headers:{...headers,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({customer:sub.customer,return_url:ret.toString()}),redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!p.ok)throw Error('portal_unavailable');const d=await p.json();const url=new URL(d.url??'');
 if(d.customer!==sub.customer||url.origin!=='https://billing.stripe.com'||url.username||url.password)throw Error('portal_unavailable');return url.toString();
}
// Moves an active subscription to a new unit price for FUTURE invoices only (no proration, billing
// cycle anchor unchanged), so an already paid period is never altered. Verified by readback.
export async function repriceStripeSubscription(key:string,account:string,subscription:string,target:{amountMinor:number;currency:string;intervalDays:number},fetcher:typeof fetch=fetch){
 if(!/^(sk|rk)_test_/.test(key)||!/^acct_[A-Za-z0-9]+$/.test(account)||!/^sub_[A-Za-z0-9]+$/.test(subscription)||!Number.isSafeInteger(target.amountMinor)||target.amountMinor<1||!/^[A-Z]{3}$/.test(target.currency)||!Number.isInteger(target.intervalDays)||target.intervalDays<1||target.intervalDays>365)throw Error('reprice_failed');
 const headers={Authorization:'Bearer '+key,'Stripe-Account':account,'Stripe-Version':'2024-10-28.acacia'};
 const read=async()=>{const r=await fetcher('https://api.stripe.com/v1/subscriptions/'+subscription,{headers,redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('reprice_failed');const d=await r.json();
  const items=d.items?.data;if(d.id!==subscription||d.livemode!==false||!['active','past_due','trialing'].includes(d.status)||!Array.isArray(items)||items.length!==1)throw Error('reprice_failed');
  const p=items[0].price,rec=p?.recurring;if(!/^si_/.test(items[0].id)||typeof p?.product!=='string'||String(p.currency).toUpperCase()!==target.currency||rec?.interval!=='day'||Number(rec.interval_count)!==target.intervalDays)throw Error('reprice_failed');
  return {item:items[0].id as string,product:p.product as string,amount:Number(p.unit_amount)};};
 const before=await read();if(before.amount===target.amountMinor)return {changed:false};
 const body=new URLSearchParams({proration_behavior:'none','items[0][id]':before.item,'items[0][price_data][currency]':target.currency.toLowerCase(),'items[0][price_data][product]':before.product,'items[0][price_data][unit_amount]':String(target.amountMinor),'items[0][price_data][recurring][interval]':'day','items[0][price_data][recurring][interval_count]':String(target.intervalDays)});
 const r=await fetcher('https://api.stripe.com/v1/subscriptions/'+subscription,{method:'POST',headers:{...headers,'Idempotency-Key':'plixfen-reprice-'+subscription+'-'+target.amountMinor,'Content-Type':'application/x-www-form-urlencoded'},body,redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('reprice_failed');
 const after=await read();if(after.amount!==target.amountMinor)throw Error('reprice_failed');return {changed:true};
}
