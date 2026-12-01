import {recordPayPalDispute} from './disputes.ts';
import {reconcilePayPalRefund} from './paypal-refunds.ts';
import {randomUUID} from 'node:crypto';
import {returnOrigin} from './request-origin.ts';
import {pool} from './connection.ts';
import {encryptCredential,decryptCredential} from '../domain/media-discovery.ts';
import {paypalToken,createPayPalOrder,capturePayPalOrder,paypalCaptureEvidence,getPayPalOrder,verifyPayPalWebhook,verifyPayPalWebhookRegistration,type PayPalCredentials} from '../domain/paypal.ts';
import {settleVerifiedOneTime} from './payments.ts';
import {syncPayPalContract,openPayPalRecurringCheckout} from './paypal-recurring.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
const key=()=>process.env.AUTH_ENCRYPTION_KEY??'';
const origin=()=>process.env.PUBLIC_ORIGIN??'';
const context=(org:string,seller:string,id:string)=>'paypal:'+org+':'+seller+':'+id;
export function paypalEnabled(){return process.env.ENABLE_PAYPAL_SANDBOX==='true'&&/^[a-f0-9]{64}$/i.test(key())&&origin().startsWith('https://');}
export async function configurePayPalSandbox(s:Scope,credentials:PayPalCredentials,fetcher:typeof fetch=fetch){
 if(!paypalEnabled())throw Error('paypal_not_enabled');const actor=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[s.organisationId,s.sellerId,s.userId]);if(!actor.rowCount)throw Error('forbidden');
 const token=await paypalToken(credentials,fetcher);
 await verifyPayPalWebhookRegistration(credentials,token,origin(),fetcher);
 // An uncaptured test order verifies default receiving merchant. No buyer
 // is redirected, no money is collected, and the validation order expires.
 await createPayPalOrder(credentials,{id:randomUUID(),amountMinor:100,currency:'GBP'},origin(),token,fetcher);
 const c=await pool.connect();try{await c.query('BEGIN');
 const current=await c.query("SELECT id,external_account_id FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND provider='paypal' AND test_mode FOR UPDATE",[s.organisationId,s.sellerId]);if(current.rowCount&&current.rows[0].external_account_id!==credentials.merchant)throw Error('merchant_conflict');
 const id=current.rows[0]?.id??randomUUID();
 const r=await c.query("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'paypal',$4,true,'verified') ON CONFLICT(provider,external_account_id,test_mode) DO UPDATE SET status='verified' WHERE merchant_accounts.organisation_id=excluded.organisation_id AND merchant_accounts.seller_id=excluded.seller_id RETURNING id",[s.organisationId,s.sellerId,id,credentials.merchant]);if(!r.rowCount)throw Error('merchant_conflict');
 await c.query('INSERT INTO paypal_sandbox_credentials VALUES($1,$2,$3,$4,$5) ON CONFLICT(organisation_id,seller_id,merchant_id) DO UPDATE SET credential_box=excluded.credential_box,webhook_id=excluded.webhook_id',[s.organisationId,s.sellerId,id,encryptCredential(JSON.stringify(credentials),key(),context(s.organisationId,s.sellerId,id)),credentials.webhook]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'merchant.paypal_sandbox_verified',$4)",[s.organisationId,randomUUID(),s.userId,JSON.stringify({merchantId:id})]);await c.query('COMMIT');return id;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
function credentials(row:any):PayPalCredentials{return JSON.parse(decryptCredential(row.credential_box,key(),context(row.organisation_id,row.seller_id,row.merchant_id)));}
async function owned(s:Scope,id:string){if(!paypalEnabled())throw Error('paypal_not_enabled');const r=await pool.query(`SELECT q.*,p.credential_box FROM checkout_intents q JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(q.organisation_id,q.seller_id,q.customer_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(q.organisation_id,q.seller_id,q.merchant_id) JOIN paypal_sandbox_credentials p ON (p.organisation_id,p.seller_id,p.merchant_id)=(q.organisation_id,q.seller_id,q.merchant_id) WHERE q.organisation_id=$1 AND q.seller_id=$2 AND q.id=$3 AND l.user_id=$4 AND q.state IN ('pending','settled') AND q.billing_mode='one_time' AND m.provider='paypal' AND m.test_mode AND m.status='verified'`,[s.organisationId,s.sellerId,id,s.userId]);if(!r.rowCount)throw Error('checkout_not_found');return r.rows[0];}
const quote=(q:any)=>({id:String(q.id),amountMinor:Number(q.price_minor),currency:String(q.currency)});
export async function openPayPalCheckout(s:Scope,id:string,fetcher:typeof fetch=fetch){
 const q=await owned(s,id);if(q.state!=='pending'||new Date(q.expires_at).getTime()<=Date.now())throw Error('checkout_not_found');
 const marked=await pool.query("UPDATE checkout_intents SET launch_started_at=coalesce(launch_started_at,now()) WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending' AND expires_at>now()",[s.organisationId,s.sellerId,id]);if(!marked.rowCount)throw Error('checkout_state_conflict');
 const cred=credentials(q),token=await paypalToken(cred,fetcher);const order=await createPayPalOrder(cred,quote(q),returnOrigin(),token,fetcher);
 const saved=await pool.query("UPDATE checkout_intents SET external_session_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending' AND (external_session_id IS NULL OR external_session_id=$4)",[s.organisationId,s.sellerId,id,order.id]);if(!saved.rowCount)throw Error('checkout_state_conflict');return order;
}
// Opens the right PayPal flow for a prepared checkout: one-time order or recurring subscription.
export async function openPayPalAny(s:Scope,id:string,fetcher:typeof fetch=fetch){
 const r=await pool.query("SELECT billing_mode FROM checkout_intents q JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(q.organisation_id,q.seller_id,q.customer_id) WHERE q.organisation_id=$1 AND q.seller_id=$2 AND q.id=$3 AND l.user_id=$4",[s.organisationId,s.sellerId,id,s.userId]);
 if(!r.rowCount)throw Error('checkout_not_found');
 return r.rows[0].billing_mode==='recurring'?openPayPalRecurringCheckout(s,id,fetcher):openPayPalCheckout(s,id,fetcher);
}
export async function capturePayPalCheckout(s:Scope,id:string,fetcher:typeof fetch=fetch){
 const q=await owned(s,id);if(!q.external_session_id)throw Error('checkout_not_found');const cred=credentials(q),token=await paypalToken(cred,fetcher);
 const evidence=await capturePayPalOrder(cred,quote(q),q.external_session_id,token,fetcher);return settleVerifiedOneTime('paypal',evidence);
}
export async function handlePayPalWebhook(merchantId:string,raw:Buffer,headers:Record<string,unknown>,fetcher:typeof fetch=fetch){
 if(!paypalEnabled()||raw.length>1024*1024)throw Error('invalid_paypal_webhook');const event=JSON.parse(raw.toString('utf8'));
 const m=await pool.query("SELECT p.* FROM paypal_sandbox_credentials p JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.seller_id,p.merchant_id) WHERE m.external_account_id=$1 AND m.provider='paypal' AND m.test_mode AND m.status='verified'",[merchantId]);if(m.rowCount!==1)throw Error('merchant_not_configured');
 const row=m.rows[0],cred=credentials(row),token=await paypalToken(cred,fetcher);await verifyPayPalWebhook(cred,token,event,headers,fetcher);
 if(String(event.event_type).startsWith('BILLING.SUBSCRIPTION.')||event.event_type==='PAYMENT.SALE.COMPLETED'){
  // The event only identifies which subscription to reconcile; all state comes from authenticated readback.
  const ext=String(event.resource?.billing_agreement_id??event.resource?.id??'');
  const ct=await pool.query('SELECT id FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND merchant_id=$3 AND external_subscription_id=$4',[row.organisation_id,row.seller_id,row.merchant_id,ext]);
  if(ct.rowCount!==1)throw Error('recurring_binding_pending');
  await syncPayPalContract(ct.rows[0].id,[row.organisation_id,row.seller_id],fetcher);return {status:'recurring_reconciled'};
 }
 if(String(event.event_type).startsWith('CUSTOMER.DISPUTE.')){const r=await recordPayPalDispute(String(merchantId),event);return r??{status:'ignored'};}
 if(event.event_type==='PAYMENT.CAPTURE.REFUNDED')return reconcilePayPalRefund(row,token,event.resource?.id,fetcher);if(event.event_type!=='PAYMENT.CAPTURE.COMPLETED')return {status:'ignored'};
 const orderId=event.resource?.supplementary_data?.related_ids?.order_id;
 const q=await pool.query('SELECT * FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND merchant_id=$3 AND external_session_id=$4',[row.organisation_id,row.seller_id,row.merchant_id,orderId]);if(q.rowCount!==1)throw Error('checkout_not_found');
 const data=await getPayPalOrder(token,orderId,fetcher);const evidence=paypalCaptureEvidence(data,quote(q.rows[0]),cred.merchant,orderId);if(evidence.paymentId!==event.resource.id)throw Error('paypal_capture_mismatch');return settleVerifiedOneTime('paypal',evidence);
}
