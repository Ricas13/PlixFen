import {isSupportedCurrency} from './currency.ts';
const base='https://api-m.sandbox.paypal.com';
export type PayPalCredentials={merchant:string;client:string;secret:string;webhook:string};
type Quote={id:string;amountMinor:number;currency:string};
const validId=(id:unknown):id is string=>typeof id==='string'&&/^[A-Za-z0-9-]{1,100}$/.test(id);
export function paypalMoney(n:number){if(!Number.isSafeInteger(n)||n<=0)throw Error('invalid_paypal_amount');return Math.floor(n/100)+'.'+String(n%100).padStart(2,'0');}
function origin(raw:string){const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('invalid_public_origin');return u.origin;}
export async function paypalToken(c:PayPalCredentials,fetcher:typeof fetch=fetch){
 if(!validId(c.merchant)||!validId(c.webhook)||!c.client||!c.secret||c.client.length>300||c.secret.length>300||c.client.includes(':'))throw Error('invalid_paypal_credentials');
 const r=await fetcher(base+'/v1/oauth2/token',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(c.client+':'+c.secret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'client_credentials'}),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('paypal_authorization_failed');const data=await r.json();if(typeof data.access_token!=='string'||!data.access_token||data.access_token.length>4096)throw Error('paypal_authorization_failed');return data.access_token as string;
}
async function api(token:string,path:string,method:string,fetcher:typeof fetch,body?:unknown,requestId?:string){
 const headers:Record<string,string>={Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'return=representation'};if(requestId)headers['PayPal-Request-Id']=requestId;
 const r=await fetcher(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('paypal_request_failed');return r.json();
}
function purchase(data:any,q:Quote,merchant:string){
 if(data.intent!=='CAPTURE'||!Array.isArray(data.purchase_units)||data.purchase_units.length!==1)throw Error('paypal_order_mismatch');const unit=data.purchase_units[0];
 if(unit.custom_id!==q.id||unit.payee?.merchant_id!==merchant||unit.amount?.currency_code!==q.currency||unit.amount?.value!==paypalMoney(q.amountMinor))throw Error('paypal_order_mismatch');return unit;
}
export async function getPayPalOrder(token:string,id:string,fetcher:typeof fetch=fetch){if(!validId(id))throw Error('invalid_paypal_order');return api(token,'/v2/checkout/orders/'+id,'GET',fetcher);}
export async function createPayPalOrder(c:PayPalCredentials,q:Quote,publicOrigin:string,token:string,fetcher:typeof fetch=fetch){
 if(!isSupportedCurrency(q.currency)||!validId(q.id))throw Error('invalid_paypal_amount');const o=origin(publicOrigin);
 // Omit an explicit payee; the authenticated REST app's default receiving
 // merchant must match the configured account on authoritative GET readback.
 const data=await api(token,'/v2/checkout/orders','POST',fetcher,{intent:'CAPTURE',purchase_units:[{custom_id:q.id,amount:{currency_code:q.currency,value:paypalMoney(q.amountMinor)}}],payment_source:{paypal:{experience_context:{return_url:o+'/shop/paypal-return',cancel_url:o+'/shop/payment-return',shipping_preference:'NO_SHIPPING',user_action:'PAY_NOW'}}}},'pfc-'+q.id.replaceAll('-',''));
 if(!validId(data.id))throw Error('invalid_paypal_order');const actual=await getPayPalOrder(token,data.id,fetcher);if(actual.id!==data.id)throw Error('paypal_order_mismatch');purchase(actual,q,c.merchant);
 const link=(data.links??[]).find((l:any)=>['approve','payer-action'].includes(l.rel));const url=new URL(link?.href??'');if(url.origin!=='https://www.sandbox.paypal.com'||url.username||url.password)throw Error('invalid_paypal_approval');return {id:data.id as string,url:url.toString()};
}
export function paypalCaptureEvidence(data:any,q:Quote,merchant:string,orderId:string){
 if(data.id!==orderId||data.status!=='COMPLETED')throw Error('paypal_capture_not_complete');const unit=purchase(data,q,merchant);const captures=unit.payments?.captures;
 if(!Array.isArray(captures)||captures.length!==1)throw Error('paypal_capture_mismatch');const cap=captures[0];if(!validId(cap.id)||cap.status!=='COMPLETED'||cap.final_capture!==true)throw Error('paypal_capture_mismatch');
 // Accept first, repair later: the order itself was matched to our checkout above (merchant, reference and order id), so what PayPal actually captured is what is recorded.
 // A different amount than quoted is flagged for a person when it is settled, instead of leaving money taken and no access.
 const cur=String(cap.amount?.currency_code??''),val=String(cap.amount?.value??'');if(!isSupportedCurrency(cur)||!/^\d{1,9}(\.\d{1,2})?$/.test(val))throw Error('paypal_capture_mismatch');
 const [whole,frac='']=val.split('.');const actual=Number(whole)*100+Number(frac.padEnd(2,'0'));if(!Number.isSafeInteger(actual)||actual<=0)throw Error('paypal_capture_mismatch');
 return {account:merchant,checkoutId:q.id,sessionId:orderId,paymentId:cap.id as string,eventId:'capture:'+cap.id,kind:'PAYMENT.CAPTURE.COMPLETED',amountMinor:actual,currency:cur};
}
export async function capturePayPalOrder(c:PayPalCredentials,q:Quote,id:string,token:string,fetcher:typeof fetch=fetch){
 let data=await getPayPalOrder(token,id,fetcher);if(data.id!==id)throw Error('paypal_order_mismatch');purchase(data,q,c.merchant);
 if(data.status==='APPROVED'){try{await api(token,'/v2/checkout/orders/'+id+'/capture','POST',fetcher,{},'pfp-'+q.id.replaceAll('-',''));}catch{/* Capture may have succeeded despite a lost response. Verify via GET. */}data=await getPayPalOrder(token,id,fetcher);}
 return paypalCaptureEvidence(data,q,c.merchant,id);
}
export async function verifyPayPalWebhook(c:PayPalCredentials,token:string,event:unknown,headers:Record<string,unknown>,fetcher:typeof fetch=fetch){
 const names=['paypal-auth-algo','paypal-cert-url','paypal-transmission-id','paypal-transmission-sig','paypal-transmission-time'];const vals=names.map(n=>headers[n]);if(vals.some(v=>typeof v!=='string'||!v||v.length>4096))throw Error('invalid_paypal_webhook');
 const cert=new URL(String(vals[1]));if(cert.protocol!=='https:'||!['api.sandbox.paypal.com','api-m.sandbox.paypal.com'].includes(cert.hostname)||cert.username||cert.password)throw Error('invalid_paypal_webhook');
 const result=await api(token,'/v1/notifications/verify-webhook-signature','POST',fetcher,{auth_algo:vals[0],cert_url:vals[1],transmission_id:vals[2],transmission_sig:vals[3],transmission_time:vals[4],webhook_id:c.webhook,webhook_event:event});if(result.verification_status!=='SUCCESS')throw Error('invalid_paypal_webhook');
}

export async function verifyPayPalWebhookRegistration(c:PayPalCredentials,token:string,publicOrigin:string,fetcher:typeof fetch=fetch){
 if(!validId(c.webhook)||!validId(c.merchant))throw Error('invalid_paypal_credentials');
 const data=await api(token,'/v1/notifications/webhooks/'+c.webhook,'GET',fetcher);
 const expected=origin(publicOrigin)+'/webhooks/paypal/test/'+c.merchant;
 if(data.id!==c.webhook||data.url!==expected||!Array.isArray(data.event_types)||!data.event_types.some((e:any)=>e.name==='PAYMENT.CAPTURE.COMPLETED'||e.name==='*'))throw Error('paypal_webhook_registration_mismatch');
}

export async function submitPayPalRefund(token:string,captureId:string,requestId:string,amountMinor:number,currency:string,fetcher:typeof fetch=fetch){
 if(!validId(captureId)||!validId(requestId)||!isSupportedCurrency(currency))throw Error('invalid_refund_request');
 const result=await api(token,'/v2/payments/captures/'+captureId+'/refund','POST',fetcher,{amount:{currency_code:currency,value:paypalMoney(amountMinor)},custom_id:requestId},'pfr-'+requestId.replaceAll('-',''));
 if(!validId(result.id)||!['COMPLETED','PENDING'].includes(result.status)||result.amount?.currency_code!==currency||result.amount?.value!==paypalMoney(amountMinor))throw Error('refund_requires_review');return result.id as string;
}
function refundMoney(m:any){if(!m||!isSupportedCurrency(m.currency_code)||typeof m.value!=='string'||!/^\d{1,12}(\.\d{1,2})?$/.test(m.value))throw Error('refund_requires_review');const [whole,fraction='']=m.value.split('.');const minor=Number(BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0')));if(!Number.isSafeInteger(minor)||minor<=0)throw Error('refund_requires_review');return {currency:String(m.currency_code),minor};}
export async function readPayPalRefund(token:string,id:string,fetcher:typeof fetch=fetch){
 if(!validId(id))throw Error('refund_requires_review');
 const r=await api(token,'/v2/payments/refunds/'+id,'GET',fetcher);if(r.id!==id||r.status!=='COMPLETED')throw Error('refund_requires_review');
 const up=(r.links??[]).filter((l:any)=>l.rel==='up'&&l.method==='GET');if(up.length!==1)throw Error('refund_requires_review');
 const url=new URL(up[0].href),match=/^\/v2\/payments\/captures\/([A-Za-z0-9-]{1,100})$/.exec(url.pathname);
 if(!['https://api-m.sandbox.paypal.com','https://api.sandbox.paypal.com'].includes(url.origin)||url.username||url.password||url.search||url.hash||!match)throw Error('refund_requires_review');
 const amount=refundMoney(r.amount),total=refundMoney(r.seller_payable_breakdown?.total_refunded_amount);if(amount.currency!==total.currency||total.minor<amount.minor)throw Error('refund_requires_review');
 const captureId=match[1],capture=await api(token,'/v2/payments/captures/'+captureId,'GET',fetcher),original=refundMoney(capture.amount);
 if(capture.id!==captureId||!['PARTIALLY_REFUNDED','REFUNDED'].includes(capture.status)||original.currency!==amount.currency||total.minor>original.minor||(capture.status==='REFUNDED'&&total.minor!==original.minor))throw Error('refund_requires_review');
 return {refundId:id,captureId,customId:typeof r.custom_id==='string'?r.custom_id:null,currency:amount.currency,amountMinor:amount.minor,totalMinor:total.minor,originalMinor:original.minor};
}
