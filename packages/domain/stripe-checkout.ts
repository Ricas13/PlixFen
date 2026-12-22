import {isSupportedCurrency} from './currency.ts';
// Sellers use their Stripe account for other things too, and one webhook endpoint serves every seller. An event about something PlixFen did not create must be acknowledged:
// answering with an error makes Stripe retry it for days and eventually switch the endpoint off for everyone. PlixFen's own objects always carry `plixfen_checkout`.
export const createdByPlixFen=(object:unknown)=>{const m=object&&typeof object==='object'?(object as {metadata?:unknown}).metadata:null;return Boolean(m&&typeof m==='object'&&(m as Record<string,unknown>).plixfen_checkout);};
const supported=(c:string)=>{if(!isSupportedCurrency(c))throw new Error('invalid_stripe_event');return c;};
import {createHmac,timingSafeEqual} from 'node:crypto';
export type StripeEvidence=Readonly<{eventId:string;kind:string;account:string;checkoutId:string;sessionId:string;paymentId:string;amountMinor:number;currency:string;testMode:true}>;
function record(x:unknown):Record<string,unknown>{if(!x||typeof x!=='object'||Array.isArray(x))throw new Error('invalid_stripe_event');return x as Record<string,unknown>;}
function field(x:unknown,pattern:RegExp){if(typeof x!=='string'||!pattern.test(x))throw new Error('invalid_stripe_event');return x;}
export function verifyStripeSignature(raw:Buffer,header:string,secret:string,nowSeconds=Math.floor(Date.now()/1000)){
 if(!secret.startsWith('whsec_')||raw.byteLength>1024*1024||header.length>4096)throw new Error('invalid_stripe_signature');
 const pairs=header.split(',').map(x=>x.split('=',2));const timestamps=pairs.filter(x=>x[0]==='t').map(x=>x[1]);const signatures=pairs.filter(x=>x[0]==='v1').map(x=>x[1]);
 if(timestamps.length!==1||!/^\d{1,12}$/.test(timestamps[0]??'')||Math.abs(nowSeconds-Number(timestamps[0]))>300)throw new Error('invalid_stripe_signature');
 const expected=createHmac('sha256',secret).update(timestamps[0]+'.').update(raw).digest();
 if(!signatures.some(s=>s&&/^[a-f0-9]{64}$/i.test(s)&&timingSafeEqual(expected,Buffer.from(s,'hex'))))throw new Error('invalid_stripe_signature');
}
export function parseStripeSettlement(raw:Buffer,header:string,secret:string,nowSeconds?:number):StripeEvidence|null{
 verifyStripeSignature(raw,header,secret,nowSeconds);
 const event=record(JSON.parse(raw.toString('utf8')));
 if(event.livemode!==false)throw new Error('live_payments_disabled');
 if(!['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(String(event.type)))return null;
 const session=record(record(event.data).object);
 if(!createdByPlixFen(session)||session.payment_status!=='paid')return null;
 if(session.mode!=='payment'||session.livemode!==false||!Number.isSafeInteger(session.amount_total)||Number(session.amount_total)<=0)throw new Error('invalid_stripe_event');
 return {eventId:field(event.id,/^evt_[a-zA-Z0-9_]+$/),kind:String(event.type),account:field(event.account,/^acct_[a-zA-Z0-9]+$/),checkoutId:field(record(session.metadata).plixfen_checkout,/^[a-f0-9-]{36}$/i),sessionId:field(session.id,/^cs_test_[a-zA-Z0-9_]+$/),paymentId:field(session.payment_intent,/^pi_[a-zA-Z0-9_]+$/),amountMinor:Number(session.amount_total),currency:supported(field(session.currency,/^[a-z]{3}$/).toUpperCase()),testMode:true};
}
export async function createStripeTestCheckout(input:{key:string;account:string;checkoutId:string;name:string;amountMinor:number;currency:string;publicOrigin:string;billing?:'one_time'|'recurring';durationDays?:number;expiresAt?:Date},fetcher:typeof fetch=fetch){
 if(!/^(sk|rk)_test_/.test(input.key)||!/^acct_[a-zA-Z0-9]+$/.test(input.account)||!Number.isSafeInteger(input.amountMinor)||input.amountMinor<=0||!isSupportedCurrency(input.currency))throw new Error('invalid_test_checkout');
 const origin=new URL(input.publicOrigin);if(origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash||(origin.protocol!=='https:'&&!(origin.protocol==='http:'&&['localhost','127.0.0.1'].includes(origin.hostname))))throw new Error('invalid_public_origin');
 const recurring=input.billing==='recurring';if(recurring&&(!Number.isSafeInteger(input.durationDays)||input.durationDays!<1||input.durationDays!>365))throw Error('invalid_test_checkout');
 const body=new URLSearchParams({mode:recurring?'subscription':'payment',success_url:origin.origin+'/shop/payment-return',cancel_url:origin.origin+'/shop/payment-return',client_reference_id:input.checkoutId,'metadata[plixfen_checkout]':input.checkoutId,'line_items[0][quantity]':'1','line_items[0][price_data][currency]':input.currency.toLowerCase(),'line_items[0][price_data][unit_amount]':String(input.amountMinor),'line_items[0][price_data][product_data][name]':input.name});

 // Left alone, Stripe keeps a checkout page payable for 24 hours, long after our own 30-minute quote (and any prorated price in it) has gone stale.
 if(input.expiresAt)body.set('expires_at',String(Math.floor(input.expiresAt.getTime()/1000)));
 // Copied by Stripe onto the charge, so a later refund of it is recognisably ours.
 if(!recurring)body.set('payment_intent_data[metadata][plixfen_checkout]',input.checkoutId);
 if(recurring){body.set('line_items[0][price_data][recurring][interval]','day');body.set('line_items[0][price_data][recurring][interval_count]',String(input.durationDays));body.set('subscription_data[metadata][plixfen_checkout]',input.checkoutId);body.set('payment_method_types[0]','card');}
 const res=await fetcher('https://api.stripe.com/v1/checkout/sessions',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+input.key,'Stripe-Account':input.account,'Stripe-Version':'2024-10-28.acacia','Idempotency-Key':'plixfen-checkout-'+input.checkoutId,'Content-Type':'application/x-www-form-urlencoded'},body,signal:AbortSignal.timeout(15000)});
 if(!res.ok)throw new Error('stripe_checkout_failed');const result=record(await res.json());const id=field(result.id,/^cs_test_[a-zA-Z0-9_]+$/);const url=new URL(field(result.url,/^https:\/\/[^\s]+$/));if(url.origin!=='https://checkout.stripe.com'||result.livemode!==false)throw new Error('invalid_stripe_checkout');return {id,url:url.toString()};
}

export async function verifyStripeTestMerchant(key:string,account:string,fetcher:typeof fetch=fetch){
 if(!/^(sk|rk)_test_/.test(key)||!/^acct_[a-zA-Z0-9]+$/.test(account))throw Error('invalid_test_merchant');
 const r=await fetcher('https://api.stripe.com/v1/account',{headers:{Authorization:'Bearer '+key,'Stripe-Account':account},redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('merchant_not_verified');const data=record(await r.json());if(data.id!==account||data.charges_enabled!==true)throw Error('merchant_not_verified');return {id:account};
}

export function parseStripeTestExpiry(raw:Buffer,header:string,secret:string,nowSeconds?:number){
 verifyStripeSignature(raw,header,secret,nowSeconds);
 const event=record(JSON.parse(raw.toString('utf8')));
 if(event.livemode!==false)throw Error('live_payments_disabled');
 if(event.type!=='checkout.session.expired')return null;
 const session=record(record(event.data).object);if(!createdByPlixFen(session))return null;
 if(!['payment','subscription'].includes(String(session.mode))||session.livemode!==false||session.status!=='expired'||session.payment_status!=='unpaid')throw Error('invalid_stripe_event');
 return {account:field(event.account,/^acct_[a-zA-Z0-9]+$/),checkoutId:field(record(session.metadata).plixfen_checkout,/^[a-f0-9-]{36}$/i),sessionId:field(session.id,/^cs_test_[a-zA-Z0-9_]+$/)};
}

export function parseStripeTestRefund(raw:Buffer,header:string,secret:string,nowSeconds?:number){
 verifyStripeSignature(raw,header,secret,nowSeconds);const event=record(JSON.parse(raw.toString('utf8')));if(event.livemode!==false)throw Error('live_payments_disabled');if(event.type!=='charge.refunded')return null;
 const charge=record(record(event.data).object);
 // Our charges always have a payment intent and a currency we sell in.
 if(typeof charge.payment_intent!=='string'||!isSupportedCurrency(String(charge.currency).toUpperCase()))return null;
 if(charge.livemode!==false||charge.paid!==true||!Number.isSafeInteger(charge.amount)||!Number.isSafeInteger(charge.amount_refunded)||Number(charge.amount_refunded)<=0||Number(charge.amount_refunded)>Number(charge.amount))throw Error('invalid_stripe_event');
 return {eventId:field(event.id,/^evt_[a-zA-Z0-9_]+$/),account:field(event.account,/^acct_[a-zA-Z0-9]+$/),chargeId:field(charge.id,/^ch_[a-zA-Z0-9_]+$/),paymentId:field(charge.payment_intent,/^pi_[a-zA-Z0-9_]+$/),amountMinor:Number(charge.amount),refundedMinor:Number(charge.amount_refunded),currency:supported(field(charge.currency,/^[a-z]{3}$/).toUpperCase()),ours:createdByPlixFen(charge)};
}
