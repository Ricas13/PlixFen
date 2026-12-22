import {noteException} from './payment-exception-log.ts';
import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {parseRecurringEvent,cancelStripeRecurring,restoreStripeRecurring,createStripePortalSession,repriceStripeSubscription} from '../domain/stripe-recurring.ts';
import {cancelPayPalRecurring} from './paypal-recurring.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
export async function handleStripeRecurringEvent(raw:Buffer,signature:string,secret:string,nowSeconds?:number){
 const e=parseRecurringEvent(raw,signature,secret,nowSeconds);if(!e)return null;const c=await pool.connect();try{await c.query('BEGIN');
 const m=await c.query("SELECT * FROM merchant_accounts WHERE provider='stripe' AND external_account_id=$1 AND test_mode AND status='verified'",[e.account]);if(m.rowCount!==1)throw Error('merchant_not_configured');
 const merchant=m.rows[0],scope=[merchant.organisation_id,merchant.seller_id];
 const checkout=await c.query("SELECT * FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND merchant_id=$4 AND billing_mode='recurring' FOR UPDATE",[...scope,e.checkoutId,merchant.id]);if(!checkout.rowCount)throw Error('checkout_not_found');const q=checkout.rows[0];
 const found=await c.query('SELECT * FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3 FOR UPDATE',[...scope,q.id]);let contract=found.rows[0];
 if(e.kind==='bind'){
 if(q.external_session_id!==e.sessionId||!['pending','settled','expired'].includes(q.state))throw Error('settlement_mismatch');
 if(contract&&contract.external_subscription_id!==e.externalSubscriptionId)throw Error('settlement_conflict');
 if(!contract){const seller=await c.query("SELECT 1 FROM sellers WHERE organisation_id=$1 AND id=$2 AND kind='admin'",scope);if(!seller.rowCount)throw Error('recurring_not_supported');
 await c.query("INSERT INTO recurring_contracts(organisation_id,seller_id,id,merchant_id,checkout_id,customer_id,version_id,server_id,provider,external_subscription_id,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'awaiting_payment')",[...scope,randomUUID(),merchant.id,q.id,q.customer_id,q.version_id,q.server_id,q.provider,e.externalSubscriptionId]);}
 await c.query('COMMIT');return {status:'recurring_bound'} as const;
 }
 if(!contract||contract.external_subscription_id!==e.externalSubscriptionId)throw Error('recurring_binding_pending');
 if(e.kind==='ended'){
 await c.query("UPDATE recurring_contracts SET status='ended',cancel_at_end=true WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,contract.id]);
 if(contract.subscription_id)await c.query("UPDATE commercial_subscriptions SET cancel_at_period_end=true WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,contract.subscription_id]);
 else await c.query("UPDATE checkout_intents SET state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending'",[...scope,q.id]);
 await c.query('COMMIT');return {status:'recurring_ended'} as const;
 }
 if(e.kind==='failed'){
 const existing=await c.query('SELECT 1 FROM recurring_invoice_receipts WHERE organisation_id=$1 AND seller_id=$2 AND merchant_id=$3 AND external_invoice_id=$4',[...scope,merchant.id,e.invoiceId]);
 const event=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,'stripe',$4,'invoice.payment_failed') ON CONFLICT DO NOTHING RETURNING event_id",[...scope,e.account,e.eventId]);
 if(event.rowCount&&!existing.rowCount&&contract.status!=='ended')await c.query("UPDATE recurring_contracts SET status='past_due' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,contract.id]);
 await c.query('COMMIT');return {status:'recurring_payment_failed'} as const;
 }
 const prior=await c.query('SELECT r.*,p.external_payment_id FROM recurring_invoice_receipts r JOIN payment_transactions p ON (p.organisation_id,p.seller_id,p.id)=(r.organisation_id,r.seller_id,r.payment_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.merchant_id=$3 AND r.external_invoice_id=$4',[...scope,merchant.id,e.invoiceId]);
 const flags:{kind:string;code?:string;detail:string}[]=[];
 if(prior.rowCount){
  if(prior.rows[0].external_payment_id!==e.paymentId||prior.rows[0].contract_id!==contract.id){
   // The same invoice was paid by a different payment: keep the first, flag this one for a person (usually a refund).
   await noteException(c,scope,merchant.id,'stripe',{paymentId:e.paymentId,kind:'extra_payment',subscription:contract.subscription_id??null,customer:q.customer_id,amount:e.amountMinor,currency:e.currency,detail:'This subscription invoice was paid twice. The customer already has access from the first payment. Usually refund this one in Stripe.'});
   await c.query('COMMIT');return {status:'needs_repair',reason:'extra_payment',subscriptionId:contract.subscription_id as string} as const;}
  await c.query('COMMIT');return {status:'duplicate',subscriptionId:contract.subscription_id as string} as const;}
 // Effective plan for this invoice's service period: an applied (provider-confirmed) plan change whose effective date has been reached,
 // otherwise the contract's current plan. Replays of older invoices are caught above by the receipt check.
 const changeRow=(await c.query("SELECT * FROM recurring_plan_changes WHERE organisation_id=$1 AND seller_id=$2 AND contract_id=$3 AND state='applied' AND effective_from<=to_timestamp($4) ORDER BY effective_from DESC LIMIT 1 FOR UPDATE",[...scope,contract.id,e.start])).rows[0];
 const eff={version:changeRow?changeRow.to_version_id:(contract.current_version_id??q.version_id),price:Number(changeRow?changeRow.new_price_minor:(contract.current_price_minor??q.price_minor)),name:String(changeRow?changeRow.new_name:(contract.current_name??q.name))};
 // Accept first, repair later: what Stripe actually billed and collected is what is recorded, and the invoice's own period is what the customer gets.
 if(eff.price!==e.amountMinor||q.currency!==e.currency||e.end-e.start!==Number(q.duration_days)*86400)flags.push({kind:'amount_differs',detail:'The invoice differs from the plan (expected '+(eff.price/100).toFixed(2)+' '+q.currency+' for '+q.duration_days+' days; received '+(e.amountMinor/100).toFixed(2)+' '+e.currency+' for '+Math.round((e.end-e.start)/86400)+' days). Access follows the period Stripe billed.'});
 if(contract.status==='ended')flags.push({kind:'needs_review',code:'contract_already_ended',detail:'This subscription had already been ended when a payment for it arrived. Access was extended anyway; check whether to refund.'});
 const start=new Date(e.start*1000),end=new Date(e.end*1000),sub=contract.subscription_id??randomUUID(),payment=randomUUID(),purchase=contract.subscription_id?randomUUID():q.id;
 if(contract.subscription_id){
 const current=await c.query('SELECT * FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[...scope,sub]);const s=current.rows[0];if(!s)throw Error('recurring_requires_review');
 if(![eff.version,changeRow?.from_version_id,contract.current_version_id??q.version_id].includes(s.version_id)||s.server_id!==q.server_id||new Date(s.period_end).getTime()!==start.getTime()||!['paid','expired'].includes(s.state))flags.push({kind:'needs_review',code:'invoice_off_schedule',detail:'This invoice did not follow on from the customer\'s current period (different dates, plan or state). Access runs to the end of the period Stripe billed; check the dates and plan are right.'});
 await c.query("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,state,expires_at,subscription_id,billing_mode) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'settled',now(),$13,'recurring')",[...scope,purchase,q.customer_id,merchant.id,eff.version,q.server_id,q.provider,eff.name+' — renewal',eff.price,q.currency,q.duration_days,sub]);
 await c.query("UPDATE commercial_subscriptions SET period_end=GREATEST(period_end,$4::timestamptz),state=CASE WHEN GREATEST(period_end,$4::timestamptz)>now() THEN 'paid' ELSE 'expired' END WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,sub,end]);
 }else{
 if(q.state!=='pending')flags.push({kind:'paid_after_expiry',detail:'The first payment arrived after its checkout had closed. Access was given anyway.'});
 await c.query("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $9::timestamptz>now() THEN 'paid' ELSE 'expired' END,$8,$9,$10,$11)",[...scope,sub,q.customer_id,q.version_id,q.provider,q.server_id,start,end,q.price_minor,q.currency]);
 await c.query("UPDATE checkout_intents SET state='settled',subscription_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,q.id,sub]);
 }
 const ev=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,'stripe',$4,'invoice.paid') ON CONFLICT DO NOTHING RETURNING event_id",[...scope,e.account,e.eventId]);if(!ev.rowCount)throw Error('settlement_event_conflict');
 await c.query('INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...scope,payment,merchant.id,purchase,e.paymentId,e.amountMinor,e.currency]);
 await c.query('INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[...scope,randomUUID(),sub,payment,start,end,e.amountMinor,e.currency]);
 await c.query('INSERT INTO recurring_invoice_receipts VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...scope,merchant.id,e.invoiceId,contract.id,payment,start,end]);
 await c.query("UPDATE recurring_contracts SET subscription_id=$4,status=CASE WHEN status='ended' THEN 'ended' ELSE 'active' END WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,contract.id,sub]);
 for(const f of flags)await noteException(c,scope,merchant.id,'stripe',{paymentId:e.paymentId,kind:f.kind,code:f.code,payment,subscription:sub,customer:q.customer_id,amount:e.amountMinor,expected:eff.price,currency:e.currency,detail:f.detail});
 if(changeRow){
  // The scheduled change takes effect with this invoice: switch the entitlement and make the new plan the contract's current plan.
  await c.query('UPDATE commercial_subscriptions SET version_id=$4,price_minor=$5 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope,sub,eff.version,eff.price]);
  await c.query('UPDATE recurring_contracts SET current_version_id=$4,current_price_minor=$5,current_name=$6 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope,contract.id,eff.version,eff.price,eff.name]);
  await c.query("UPDATE recurring_plan_changes SET state='completed',updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,changeRow.id]);
  if(changeRow.kind==='downgrade')await c.query('INSERT INTO subscription_plan_history(organisation_id,seller_id,id,subscription_id,old_version_id,new_version_id,payment_id,change_kind) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...scope,randomUUID(),sub,changeRow.from_version_id,eff.version,payment,'downgrade_renewal']);
 }
 await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[...scope,randomUUID(),'sandbox-payment:'+payment,JSON.stringify({subscriptionId:sub,testMode:true})]);
 await c.query('COMMIT');return {status:'settled',subscriptionId:sub as string} as const;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function customerRecurringContracts(s:Scope){const r=await pool.query(`SELECT r.id,r.status,r.cancel_at_end,v.name FROM recurring_contracts r JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(r.organisation_id,r.seller_id,r.customer_id) JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(r.organisation_id,r.seller_id,r.version_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND l.user_id=$3`,[s.organisationId,s.sellerId,s.userId]);return r.rows.map(x=>({id:String(x.id),status:String(x.status),cancelAtEnd:Boolean(x.cancel_at_end),name:String(x.name)}));}
export async function requestRecurringCancellation(s:Scope,id:string,key:string,fetcher:typeof fetch=fetch){
 const provider=await pool.query("SELECT m.provider FROM recurring_contracts r JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(r.organisation_id,r.seller_id,r.merchant_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.id=$3",[s.organisationId,s.sellerId,id]);
 if(provider.rows[0]?.provider==='paypal'){await cancelPayPalRecurring(s,id,fetcher);return;}
 const r=await pool.query(`SELECT r.*,m.external_account_id FROM recurring_contracts r JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(r.organisation_id,r.seller_id,r.customer_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(r.organisation_id,r.seller_id,r.merchant_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.id=$3 AND l.user_id=$4 AND r.status<>'ended' AND m.test_mode AND m.provider='stripe'`,[s.organisationId,s.sellerId,id,s.userId]);if(!r.rowCount)throw Error('recurring_not_found');const row=r.rows[0];
 await cancelStripeRecurring(key,row.external_account_id,row.external_subscription_id,fetcher);
 const c=await pool.connect();try{await c.query('BEGIN');await c.query('UPDATE recurring_contracts SET cancel_at_end=true WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[s.organisationId,s.sellerId,id]);if(row.subscription_id)await c.query('UPDATE commercial_subscriptions SET cancel_at_period_end=true WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[s.organisationId,s.sellerId,row.subscription_id]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

async function ownedContract(s:Scope,id:string){
 const r=await pool.query(`SELECT r.*,m.external_account_id,m.provider AS payment_provider FROM recurring_contracts r JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(r.organisation_id,r.seller_id,r.customer_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(r.organisation_id,r.seller_id,r.merchant_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.id=$3 AND l.user_id=$4 AND m.test_mode`,[s.organisationId,s.sellerId,id,s.userId]);
 if(!r.rowCount)throw Error('recurring_not_found');return r.rows[0];
}
// Restore a subscription that was set to cancel at period end. PayPal subscriptions that were cancelled cannot be reactivated by the API; the customer starts a new subscription instead.
export async function restoreRecurring(s:Scope,id:string,key:string,fetcher:typeof fetch=fetch){
 const row=await ownedContract(s,id);if(row.payment_provider!=='stripe'||row.status==='ended'||!row.cancel_at_end)throw Error('recurring_not_restorable');
 if(row.subscription_id){const sub=await pool.query('SELECT period_end FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[s.organisationId,s.sellerId,row.subscription_id]);if(!sub.rowCount||new Date(sub.rows[0].period_end).getTime()<=Date.now())throw Error('recurring_not_restorable');}
 await restoreStripeRecurring(key,row.external_account_id,row.external_subscription_id,fetcher);
 const c=await pool.connect();try{await c.query('BEGIN');await c.query('UPDATE recurring_contracts SET cancel_at_end=false WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND status<>\'ended\'',[s.organisationId,s.sellerId,id]);if(row.subscription_id)await c.query('UPDATE commercial_subscriptions SET cancel_at_period_end=false WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[s.organisationId,s.sellerId,row.subscription_id]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'recurring.restored',$4)",[s.organisationId,randomUUID(),s.userId,JSON.stringify({contractId:id})]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Hosted payment-method management URL for the customer's own contract.
export async function paymentMethodUrl(s:Scope,id:string,key:string,publicOrigin:string,fetcher:typeof fetch=fetch){
 const row=await ownedContract(s,id);if(row.status==='ended')throw Error('recurring_not_found');
 if(row.payment_provider==='paypal')return 'https://www.sandbox.paypal.com/myaccount/autopay/';
 return createStripePortalSession(key,row.external_account_id,row.external_subscription_id,publicOrigin+'/',fetcher);
}
// Worker: pushes scheduled plan changes to Stripe so the next invoice uses the new price (no proration, billing dates
// unchanged because plan changes are limited to the same billing interval), and reverts cancelled downgrades.
export async function pushRecurringPlanChanges(key:string,fetcher:typeof fetch=fetch){
 const rows=await pool.query(`SELECT ch.*,rc.external_subscription_id,rc.current_price_minor,q.price_minor AS original_price,m.external_account_id FROM recurring_plan_changes ch JOIN recurring_contracts rc ON (rc.organisation_id,rc.seller_id,rc.id)=(ch.organisation_id,ch.seller_id,ch.contract_id) JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.id)=(rc.organisation_id,rc.seller_id,rc.checkout_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(rc.organisation_id,rc.seller_id,rc.merchant_id) WHERE ch.state IN ('pending','revert_pending') AND rc.status='active' AND m.provider='stripe' AND m.test_mode`);
 let n=0;
 for(const r of rows.rows){try{
  const revert=r.state==='revert_pending';const price=revert?Number(r.current_price_minor??r.original_price):Number(r.new_price_minor);
  await repriceStripeSubscription(key,r.external_account_id,r.external_subscription_id,{amountMinor:price,currency:r.currency,intervalDays:r.duration_days},fetcher);
  // Guard on the state we read so a concurrent customer action is never overwritten.
  await pool.query("UPDATE recurring_plan_changes SET state=$4,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state=$5",[r.organisation_id,r.seller_id,r.id,revert?'cancelled':'applied',r.state]);n++;
 }catch(e){console.warn('Recurring plan change requires retry or review'+(process.env.LOG_ERROR_DETAIL==='true'&&e instanceof Error?': '+e.message:''));}}
 return n;
}
