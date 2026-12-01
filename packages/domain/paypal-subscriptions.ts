import {isSupportedCurrency} from './currency.ts';
// PayPal Subscriptions (Billing API v1) client. Request/response shapes follow the
// documented v1 API but were NOT verified against live documentation or a sandbox in
// this build; every response is strictly validated so a mismatch fails closed.
import {paypalMoney} from './paypal.ts';
const base='https://api-m.sandbox.paypal.com';
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(id);
export type PlanSpec={versionId:string;name:string;amountMinor:number;currency:string;durationDays:number};
export type PayPalTransaction={id:string;amountMinor:number;currency:string;time:Date};
async function api(token:string,path:string,method:string,fetcher:typeof fetch,body?:unknown,requestId?:string){
 const headers:Record<string,string>={Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'return=representation'};if(requestId)headers['PayPal-Request-Id']=requestId;
 const r=await fetcher(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
 if(!r.ok)throw Error('paypal_request_failed');if(r.status===204)return {};return r.json();
}
export function validatePlanSpec(p:PlanSpec){
 if(!validId(p.versionId)||!isSupportedCurrency(p.currency)||!Number.isInteger(p.durationDays)||p.durationDays<1||p.durationDays>365||!p.name||p.name.length>120)throw Error('invalid_paypal_plan');paypalMoney(p.amountMinor);
}
export async function createPayPalProduct(token:string,name:string,requestId:string,fetcher:typeof fetch=fetch){
 const d=await api(token,'/v1/catalogs/products','POST',fetcher,{name:name.slice(0,127),type:'SERVICE'},'prod-'+requestId);if(!validId(d.id))throw Error('invalid_paypal_product');return d.id as string;
}
export async function createPayPalPlan(token:string,productId:string,p:PlanSpec,fetcher:typeof fetch=fetch){
 validatePlanSpec(p);
 const d=await api(token,'/v1/billing/plans','POST',fetcher,{product_id:productId,name:p.name.slice(0,127),status:'ACTIVE',billing_cycles:[{frequency:{interval_unit:'DAY',interval_count:p.durationDays},tenure_type:'REGULAR',sequence:1,total_cycles:0,pricing_scheme:{fixed_price:{value:paypalMoney(p.amountMinor),currency_code:p.currency}}}],payment_preferences:{auto_bill_outstanding:true,payment_failure_threshold:3,setup_fee_failure_action:'CANCEL'}},'plan-'+p.versionId.replaceAll('-','')+'-'+p.durationDays+'-'+p.amountMinor+p.currency);
 if(!validId(d.id))throw Error('invalid_paypal_plan');
 // Authoritative readback: price, currency and interval must be exactly what was requested.
 const actual=await api(token,'/v1/billing/plans/'+d.id,'GET',fetcher);assertPlan(actual,d.id,p);return d.id as string;
}
export function assertPlan(actual:any,id:string,p:PlanSpec){
 const cycle=actual?.billing_cycles?.[0];
 if(actual?.id!==id||actual.status!=='ACTIVE'||actual.billing_cycles?.length!==1||cycle?.tenure_type!=='REGULAR'||cycle.frequency?.interval_unit!=='DAY'||Number(cycle.frequency?.interval_count)!==p.durationDays||cycle.pricing_scheme?.fixed_price?.currency_code!==p.currency||cycle.pricing_scheme?.fixed_price?.value!==paypalMoney(p.amountMinor)||Number(cycle.total_cycles)!==0)throw Error('paypal_plan_mismatch');
}
export async function createPayPalSubscription(token:string,planId:string,checkoutId:string,publicOrigin:string,fetcher:typeof fetch=fetch){
 if(!validId(planId)||!validId(checkoutId))throw Error('invalid_paypal_subscription');const o=new URL(publicOrigin);if(o.protocol!=='https:'||o.username||o.password)throw Error('invalid_public_origin');
 const d=await api(token,'/v1/billing/subscriptions','POST',fetcher,{plan_id:planId,custom_id:checkoutId,application_context:{return_url:o.origin+'/shop/paypal-return',cancel_url:o.origin+'/shop/payment-return',user_action:'SUBSCRIBE_NOW',shipping_preference:'NO_SHIPPING'}},'sub-'+checkoutId.replaceAll('-',''));
 if(!validId(d.id))throw Error('invalid_paypal_subscription');const link=(d.links??[]).find((l:any)=>l.rel==='approve');const url=new URL(link?.href??'');
 if(url.origin!=='https://www.sandbox.paypal.com'||url.username||url.password)throw Error('invalid_paypal_approval');return {id:d.id as string,url:url.toString()};
}
export type SubscriptionState={id:string;status:'APPROVAL_PENDING'|'APPROVED'|'ACTIVE'|'SUSPENDED'|'CANCELLED'|'EXPIRED';planId:string;customId:string;failedPayments:number};
export function parseSubscription(d:any,expect:{id:string;planId:string;checkoutId:string}):SubscriptionState{
 if(d?.id!==expect.id||d.plan_id!==expect.planId||d.custom_id!==expect.checkoutId)throw Error('paypal_subscription_mismatch');
 if(!['APPROVAL_PENDING','APPROVED','ACTIVE','SUSPENDED','CANCELLED','EXPIRED'].includes(d.status))throw Error('paypal_subscription_mismatch');
 const failed=Number(d.billing_info?.failed_payments_count??0);if(!Number.isInteger(failed)||failed<0)throw Error('paypal_subscription_mismatch');
 return {id:d.id,status:d.status,planId:d.plan_id,customId:d.custom_id,failedPayments:failed};
}
export async function getPayPalSubscription(token:string,id:string,expect:{planId:string;checkoutId:string},fetcher:typeof fetch=fetch){
 if(!validId(id))throw Error('invalid_paypal_subscription');return parseSubscription(await api(token,'/v1/billing/subscriptions/'+id,'GET',fetcher),{id,...expect});
}
export function parseMinor(m:any){
 if(!m||!isSupportedCurrency(m.currency_code)||typeof m.value!=='string'||!/^\d{1,12}(\.\d{1,2})?$/.test(m.value))throw Error('paypal_transaction_mismatch');
 const [w,f='']=m.value.split('.');return {currency:String(m.currency_code),minor:Number(BigInt(w)*100n+BigInt(f.padEnd(2,'0')))};
}
// Completed payments in [from,to]. Windows are chunked so a long outage is still recovered.
export async function listPayPalTransactions(token:string,id:string,from:Date,to:Date,fetcher:typeof fetch=fetch):Promise<PayPalTransaction[]>{
 if(!validId(id))throw Error('invalid_paypal_subscription');const out:PayPalTransaction[]=[];const step=30*86400000;
 for(let t=from.getTime(),i=0;t<to.getTime()&&i<48;t+=step,i++){
  const end=new Date(Math.min(t+step,to.getTime()));
  const d=await api(token,'/v1/billing/subscriptions/'+id+'/transactions?start_time='+encodeURIComponent(new Date(t).toISOString())+'&end_time='+encodeURIComponent(end.toISOString()),'GET',fetcher);
  for(const x of d.transactions??[]){if(x.status!=='COMPLETED')continue;if(!validId(x.id))throw Error('paypal_transaction_mismatch');const m=parseMinor(x.amount_with_breakdown?.gross_amount);const time=new Date(x.time);if(Number.isNaN(time.getTime()))throw Error('paypal_transaction_mismatch');if(!out.some(o=>o.id===x.id))out.push({id:x.id,amountMinor:m.minor,currency:m.currency,time});}
 }
 return out.sort((a,b)=>a.time.getTime()-b.time.getTime());
}
export async function cancelPayPalSubscription(token:string,id:string,fetcher:typeof fetch=fetch){
 if(!validId(id))throw Error('invalid_paypal_subscription');await api(token,'/v1/billing/subscriptions/'+id+'/cancel','POST',fetcher,{reason:'Cancelled by customer'});
}
// Plan changes: PayPal's revise endpoint can move a subscription to another plan, but payer approval
// may be required and PayPal does not provide equivalent automatic proration. Upgrades are therefore
// charged as a separate one-time prorated order and the revise call is issued only for the plan used
// at the next renewal; the caller must confirm the result by readback.
export async function revisePayPalSubscription(token:string,id:string,newPlanId:string,fetcher:typeof fetch=fetch){
 if(!validId(id)||!validId(newPlanId))throw Error('invalid_paypal_subscription');
 const d=await api(token,'/v1/billing/subscriptions/'+id+'/revise','POST',fetcher,{plan_id:newPlanId});
 const link=(d.links??[]).find((l:any)=>l.rel==='approve');if(!link)return {approvalUrl:null as string|null};
 const url=new URL(link.href);if(url.origin!=='https://www.sandbox.paypal.com'||url.username||url.password)throw Error('invalid_paypal_approval');return {approvalUrl:url.toString()};
}
