import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {returnOrigin} from './request-origin.ts';
import {pool} from './connection.ts';
import {noteException} from './payment-exception-log.ts';
import {decryptCredential} from '../domain/media-discovery.ts';
import {paypalToken,type PayPalCredentials} from '../domain/paypal.ts';
import {createPayPalProduct,createPayPalPlan,createPayPalSubscription,getPayPalSubscription,listPayPalTransactions,cancelPayPalSubscription,type PayPalTransaction} from '../domain/paypal-subscriptions.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
const key=()=>process.env.AUTH_ENCRYPTION_KEY??'';
const origin=()=>process.env.PUBLIC_ORIGIN??'';
const ctx=(org:string,seller:string,id:string)=>'paypal:'+org+':'+seller+':'+id;
function credentials(row:any):PayPalCredentials{return JSON.parse(decryptCredential(row.credential_box,key(),ctx(row.organisation_id,row.seller_id,row.merchant_id)));}
async function ownedRecurring(s:Scope,id:string){
 const r=await pool.query(`SELECT q.*,p.credential_box FROM checkout_intents q JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(q.organisation_id,q.seller_id,q.customer_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(q.organisation_id,q.seller_id,q.merchant_id) JOIN paypal_sandbox_credentials p ON (p.organisation_id,p.seller_id,p.merchant_id)=(q.organisation_id,q.seller_id,q.merchant_id) WHERE q.organisation_id=$1 AND q.seller_id=$2 AND q.id=$3 AND l.user_id=$4 AND q.state='pending' AND q.billing_mode='recurring' AND m.provider='paypal' AND m.test_mode AND m.status='verified'`,[s.organisationId,s.sellerId,id,s.userId]);
 if(!r.rowCount)throw Error('checkout_not_found');return r.rows[0];
}
// Seller-specific recurring agreement: product and plan are created with the seller's own
// credentials, so the plan can only bill into that seller's PayPal account.
async function ensurePlan(q:any,token:string,fetcher:typeof fetch){
 const keyArgs=[q.organisation_id,q.seller_id,q.merchant_id,q.version_id,q.price_minor,q.currency,q.duration_days];
 const found=await pool.query('SELECT external_plan_id FROM paypal_plans WHERE organisation_id=$1 AND seller_id=$2 AND merchant_id=$3 AND version_id=$4 AND amount_minor=$5 AND currency=$6 AND duration_days=$7',keyArgs);
 if(found.rowCount)return found.rows[0].external_plan_id as string;
 const spec={versionId:q.version_id,name:q.name,amountMinor:Number(q.price_minor),currency:q.currency,durationDays:q.duration_days};
 const product=await createPayPalProduct(token,q.name,String(q.version_id).replaceAll('-',''),fetcher);const plan=await createPayPalPlan(token,product,spec,fetcher);
 await pool.query('INSERT INTO paypal_plans(organisation_id,seller_id,merchant_id,version_id,amount_minor,currency,duration_days,external_product_id,external_plan_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING',[...keyArgs,product,plan]);
 const again=await pool.query('SELECT external_plan_id FROM paypal_plans WHERE organisation_id=$1 AND seller_id=$2 AND merchant_id=$3 AND version_id=$4 AND amount_minor=$5 AND currency=$6 AND duration_days=$7',keyArgs);return again.rows[0].external_plan_id as string;
}
export async function openPayPalRecurringCheckout(s:Scope,id:string,fetcher:typeof fetch=fetch){
 const q=await ownedRecurring(s,id);if(new Date(q.expires_at).getTime()<=Date.now())throw Error('checkout_not_found');
 const reseller=await pool.query("SELECT 1 FROM sellers WHERE organisation_id=$1 AND id=$2 AND kind='admin'",[q.organisation_id,q.seller_id]);if(!reseller.rowCount)throw Error('recurring_not_supported');
 const marked=await pool.query("UPDATE checkout_intents SET launch_started_at=coalesce(launch_started_at,now()) WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending' AND expires_at>now()",[s.organisationId,s.sellerId,id]);if(!marked.rowCount)throw Error('checkout_state_conflict');
 const cred=credentials(q),token=await paypalToken(cred,fetcher),planId=await ensurePlan(q,token,fetcher);
 const existing=await pool.query('SELECT external_subscription_id FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3',[s.organisationId,s.sellerId,id]);
 if(existing.rowCount){const sub=await getPayPalSubscription(token,existing.rows[0].external_subscription_id,{planId,checkoutId:id},fetcher);if(sub.status!=='APPROVAL_PENDING')throw Error('checkout_state_conflict');}
 const created=await createPayPalSubscription(token,planId,id,returnOrigin(),fetcher);
 await pool.query("UPDATE checkout_intents SET external_session_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending' AND (external_session_id IS NULL OR external_session_id=$4)",[s.organisationId,s.sellerId,id,created.id]);
 await pool.query("INSERT INTO recurring_contracts(organisation_id,seller_id,id,merchant_id,checkout_id,customer_id,version_id,server_id,provider,external_subscription_id,external_plan_id,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'awaiting_payment') ON CONFLICT(organisation_id,seller_id,checkout_id) DO NOTHING",[s.organisationId,s.sellerId,randomUUID(),q.merchant_id,id,q.customer_id,q.version_id,q.server_id,q.provider,created.id,planId]);
 const bound=await pool.query('SELECT 1 FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3 AND external_subscription_id=$4',[s.organisationId,s.sellerId,id,created.id]);if(!bound.rowCount)throw Error('checkout_state_conflict');
 return created;
}
// Settles one verified PayPal payment as a paid interval. Idempotent per PayPal transaction id.
async function settleTransaction(contractId:string,scope:string[],tx:PayPalTransaction){
 const c=await pool.connect();try{await c.query('BEGIN');
 const ct=await c.query('SELECT * FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[...scope,contractId]);const contract=ct.rows[0];
 const dup=await c.query('SELECT 1 FROM recurring_invoice_receipts WHERE organisation_id=$1 AND seller_id=$2 AND merchant_id=$3 AND external_invoice_id=$4',[...scope,contract.merchant_id,tx.id]);if(dup.rowCount){await c.query('COMMIT');return 'duplicate' as const;}
 const qr=await c.query('SELECT * FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[...scope,contract.checkout_id]);const q=qr.rows[0];
 const merchant=(await c.query('SELECT external_account_id FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope,contract.merchant_id])).rows[0];
 // Accept first, repair later: PayPal confirmed (authenticated readback) that this money was collected for this subscription, so it is recorded, and anything unusual is listed for a person.
 const flags:{kind:string;code?:string;detail:string}[]=[];
 if(Number(q.price_minor)!==tx.amountMinor||q.currency!==tx.currency)flags.push({kind:'amount_differs',detail:'PayPal collected '+(tx.amountMinor/100).toFixed(2)+' '+tx.currency+' but the plan costs '+(Number(q.price_minor)/100).toFixed(2)+' '+q.currency+'. Access was given as for the plan; check whether to top up or refund.'});
 if(contract.status==='ended')flags.push({kind:'needs_review',code:'contract_already_ended',detail:'This subscription had already been ended when a payment for it arrived. Access was extended anyway; check whether to refund.'});
 const duration=Number(q.duration_days)*86400000;let sub=contract.subscription_id as string|null,start=tx.time;
 if(sub){const cur=(await c.query('SELECT * FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[...scope,sub])).rows[0];
  if(!cur)throw Error('recurring_requires_review');
  if(cur.version_id!==q.version_id||cur.server_id!==q.server_id||!['paid','expired'].includes(cur.state))flags.push({kind:'needs_review',code:'invoice_off_schedule',detail:'The customer\'s plan has changed since this PayPal subscription started. Access was extended; check the plan and price are right.'});
  const end=new Date(cur.period_end);if(tx.time.getTime()<=end.getTime())start=end;}
 else if(q.state!=='pending')flags.push({kind:'paid_after_expiry',detail:'The first payment arrived after its checkout had closed. Access was given anyway.'});
 const end=new Date(start.getTime()+duration),payment=randomUUID(),purchase=sub?randomUUID():q.id;
 if(sub){
  await c.query("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,state,expires_at,subscription_id,billing_mode) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'settled',now(),$13,'recurring')",[...scope,purchase,q.customer_id,q.merchant_id,q.version_id,q.server_id,q.provider,q.name+' — renewal',q.price_minor,q.currency,q.duration_days,sub]);
  await c.query("UPDATE commercial_subscriptions SET period_end=$4,state=CASE WHEN $4::timestamptz>now() THEN 'paid' ELSE 'expired' END WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,sub,end]);
 }else{
  sub=randomUUID();
  await c.query("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $9::timestamptz>now() THEN 'paid' ELSE 'expired' END,$8,$9,$10,$11)",[...scope,sub,q.customer_id,q.version_id,q.provider,q.server_id,start,end,q.price_minor,q.currency]);
  await c.query("UPDATE checkout_intents SET state='settled',subscription_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,q.id,sub]);
 }
 const ev=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,'paypal',$4,'subscription.payment') ON CONFLICT DO NOTHING RETURNING event_id",[...scope,merchant.external_account_id,'sub-payment:'+tx.id]);if(!ev.rowCount)throw Error('settlement_event_conflict');
 await c.query('INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...scope,payment,contract.merchant_id,purchase,tx.id,tx.amountMinor,tx.currency]);
 await c.query('INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[...scope,randomUUID(),sub,payment,start,end,tx.amountMinor,tx.currency]);
 await c.query('INSERT INTO recurring_invoice_receipts VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...scope,contract.merchant_id,tx.id,contract.id,payment,start,end]);
 await c.query("UPDATE recurring_contracts SET subscription_id=$4,status=CASE WHEN status='ended' THEN 'ended' ELSE 'active' END WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,contract.id,sub]);
 for(const f of flags)await noteException(c,scope,contract.merchant_id,'paypal',{paymentId:tx.id,kind:f.kind,code:f.code,payment,checkout:purchase,subscription:sub,customer:q.customer_id,amount:tx.amountMinor,expected:Number(q.price_minor),currency:tx.currency,detail:f.detail});
 await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[...scope,randomUUID(),'sandbox-payment:'+payment,JSON.stringify({subscriptionId:sub,testMode:true})]);
 await c.query('COMMIT');return 'settled' as const;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Authoritative reconciliation of one PayPal subscription: all state comes from authenticated
// readback of the subscription and its transactions, never from the webhook body or browser
// return. Safe to call repeatedly and handles missing, duplicate and out-of-order events.
export async function syncPayPalContract(contractId:string,scope:string[],fetcher:typeof fetch=fetch){
 const r=await pool.query(`SELECT r.*,p.credential_box FROM recurring_contracts r JOIN paypal_sandbox_credentials p ON (p.organisation_id,p.seller_id,p.merchant_id)=(r.organisation_id,r.seller_id,r.merchant_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(r.organisation_id,r.seller_id,r.merchant_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.id=$3 AND m.provider='paypal' AND m.test_mode AND m.status='verified' AND r.external_plan_id IS NOT NULL`,[...scope,contractId]);
 if(r.rowCount!==1)throw Error('recurring_not_found');const row=r.rows[0];const cred=credentials(row),token=await paypalToken(cred,fetcher);
 const sub=await getPayPalSubscription(token,row.external_subscription_id,{planId:row.external_plan_id,checkoutId:row.checkout_id},fetcher);
 const results:string[]=[];
 if(['ACTIVE','SUSPENDED','CANCELLED','EXPIRED'].includes(sub.status)){
  const txs=await listPayPalTransactions(token,row.external_subscription_id,new Date(new Date(row.created_at).getTime()-3600000),new Date(),fetcher);
  for(const tx of txs)results.push(await settleTransaction(contractId,scope,tx));
 }
 const c=await pool.connect();try{await c.query('BEGIN');
 const cur=(await c.query('SELECT * FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[...scope,contractId])).rows[0];
 let status=cur.status;
 if(sub.status==='CANCELLED'||sub.status==='EXPIRED'){status='ended';
  await c.query("UPDATE recurring_contracts SET status='ended',cancel_at_end=true,last_synced_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,contractId]);
  if(cur.subscription_id)await c.query('UPDATE commercial_subscriptions SET cancel_at_period_end=true WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope,cur.subscription_id]);
  else await c.query("UPDATE checkout_intents SET state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending'",[...scope,cur.checkout_id]);
 }else if(sub.status==='APPROVAL_PENDING'&&!cur.subscription_id){
  // Abandoned approval: once the server-side checkout has expired, release the contract and reservation.
  const expired=await c.query("UPDATE checkout_intents SET state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending' AND expires_at<now()",[...scope,cur.checkout_id]);
  if(expired.rowCount)await c.query("UPDATE recurring_contracts SET status='ended',last_synced_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,contractId]);
  else await c.query('UPDATE recurring_contracts SET last_synced_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope,contractId]);
 }else{
  // PayPal is the authority: a subscription we had given up on (its approval came after our checkout expired) but which PayPal is billing is live, and must be cancellable.
  if(cur.status==='ended'&&sub.status==='ACTIVE')status='active';
  // A subscription only stays "past due" while PayPal reports failures or suspension and no newer payment settled.
  if(cur.status!=='ended'&&cur.subscription_id&&(sub.status==='SUSPENDED'||sub.failedPayments>0)&&!results.includes('settled'))status='past_due';
  else if(cur.status==='past_due'&&sub.status==='ACTIVE'&&sub.failedPayments===0)status='active';
  await c.query('UPDATE recurring_contracts SET status=$4,cancel_at_end=CASE WHEN status=\'ended\' AND $4=\'active\' THEN false ELSE cancel_at_end END,last_synced_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope,contractId,status]);
 }
 await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 return {status:sub.status,results};
}
export async function confirmPayPalSubscription(s:Scope,checkoutId:string,fetcher:typeof fetch=fetch){
 const r=await pool.query(`SELECT r.id FROM recurring_contracts r JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(r.organisation_id,r.seller_id,r.customer_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.checkout_id=$3 AND l.user_id=$4`,[s.organisationId,s.sellerId,checkoutId,s.userId]);
 if(!r.rowCount)throw Error('checkout_not_found');return syncPayPalContract(r.rows[0].id,[s.organisationId,s.sellerId],fetcher);
}
export async function cancelPayPalRecurring(s:Scope,contractId:string,fetcher:typeof fetch=fetch){
 const r=await pool.query(`SELECT r.*,p.credential_box FROM recurring_contracts r JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(r.organisation_id,r.seller_id,r.customer_id) JOIN paypal_sandbox_credentials p ON (p.organisation_id,p.seller_id,p.merchant_id)=(r.organisation_id,r.seller_id,r.merchant_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.id=$3 AND l.user_id=$4 AND r.status<>'ended'`,[s.organisationId,s.sellerId,contractId,s.userId]);
 if(!r.rowCount)throw Error('recurring_not_found');const row=r.rows[0];const token=await paypalToken(credentials(row),fetcher);
 await cancelPayPalSubscription(token,row.external_subscription_id,fetcher);
 // Final state is confirmed by readback; paid access remains until the paid period ends.
 return syncPayPalContract(contractId,[s.organisationId,s.sellerId],fetcher);
}
// Worker: recovers missing webhooks by reconciling every open PayPal contract.
export async function reconcileOpenPayPalContracts(fetcher:typeof fetch=fetch){
 if(!/^[a-f0-9]{64}$/i.test(key())||process.env.ENABLE_PAYPAL_SANDBOX!=='true')return 0;
 const rows=await pool.query("SELECT r.id,r.organisation_id,r.seller_id FROM recurring_contracts r JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(r.organisation_id,r.seller_id,r.merchant_id) WHERE m.provider='paypal' AND r.status IN ('awaiting_payment','active','past_due') AND (r.last_synced_at IS NULL OR r.last_synced_at<now()-interval '15 minutes') ORDER BY r.last_synced_at NULLS FIRST LIMIT 25");
 let n=0;for(const x of rows.rows){try{await syncPayPalContract(x.id,[x.organisation_id,x.seller_id],fetcher);n++;}catch{console.warn('PayPal contract reconciliation requires retry or review');}}return n;
}
