import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {parseRecurringEvent,cancelStripeRecurring,repriceStripeSubscription} from '../domain/stripe-recurring.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export async function handleMembershipRecurring(raw:Buffer,signature:string,secret:string,nowSeconds?:number){
 const e=parseRecurringEvent(raw,signature,secret,nowSeconds);if(!e)return null;
 const c=await pool.connect();try{await c.query('BEGIN');
 const r=await c.query("SELECT p.*,m.external_account_id FROM reseller_funding_purchases p JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.merchant_seller_id,p.merchant_id) WHERE p.id=$1 AND p.billing_mode='recurring' AND m.provider='stripe' AND m.test_mode FOR UPDATE OF p",[e.checkoutId]);if(!r.rowCount){await c.query('COMMIT');return null;}const p=r.rows[0],scope=[p.organisation_id,p.seller_id];
 if(p.external_account_id!==e.account||p.kind!=='membership')throw Error('settlement_mismatch');
 const contract=(await c.query('SELECT * FROM reseller_membership_contracts WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3 FOR UPDATE',[...scope,p.id])).rows[0];if(!contract)throw Error('recurring_binding_pending');
 if(e.kind==='bind'){
 if(p.external_session_id!==e.sessionId||!['pending','settled'].includes(p.state)||contract.external_subscription_id&&contract.external_subscription_id!==e.externalSubscriptionId||contract.status==='ended')throw Error('settlement_mismatch');
 await c.query('UPDATE reseller_membership_contracts SET external_subscription_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3',[...scope,p.id,e.externalSubscriptionId]);await c.query('COMMIT');return {status:'membership_bound'} as const;
 }
 if(contract.external_subscription_id!==e.externalSubscriptionId)throw Error('recurring_binding_pending');
 if(e.kind==='ended'){await c.query("UPDATE reseller_membership_contracts SET status='ended',cancel_at_end=true WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3",[...scope,p.id]);await c.query("UPDATE reseller_funding_purchases SET state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending'",[...scope,p.id]);await c.query('COMMIT');return {status:'membership_ended'} as const;}
 const receipt=await c.query('SELECT * FROM reseller_membership_receipts WHERE organisation_id=$1 AND seller_id=$2 AND external_invoice_id=$3',[...scope,e.invoiceId]);
 if(e.kind==='failed'){if(!receipt.rowCount&&contract.status!=='ended')await c.query("UPDATE reseller_membership_contracts SET status='past_due' WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3",[...scope,p.id]);await c.query('COMMIT');return {status:'membership_payment_failed'} as const;}
 // Locked per paid period: the expected invoice price is the latest APPLIED scheduled price effective at the period start, else the purchased price.
 const sched=await c.query("SELECT price_minor FROM membership_price_schedule WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3 AND state='applied' AND effective_from<=to_timestamp($4) ORDER BY effective_from DESC LIMIT 1",[...scope,p.id,e.start]);
 const expected=Number(sched.rows[0]?.price_minor??p.price_minor);
 if(e.amountMinor!==expected||e.currency!==p.currency||e.end-e.start!==Number(p.amount)*86400)throw Error('settlement_mismatch');
 if(receipt.rowCount){const old=receipt.rows[0];if(old.external_payment_id!==e.paymentId||old.checkout_id!==p.id||new Date(old.starts_at).getTime()!==e.start*1000||new Date(old.ends_at).getTime()!==e.end*1000)throw Error('settlement_conflict');await c.query('COMMIT');return {status:'membership_duplicate'} as const;}
 if(contract.status==='ended'||contract.last_period_end&&new Date(contract.last_period_end).getTime()!==e.start*1000||!contract.last_period_end&&p.state!=='pending')throw Error('recurring_requires_review');
 const agreement=await c.query('SELECT mode FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',scope);if(agreement.rows[0]?.mode!=='membership')throw Error('funding_conflict');
 const event=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,'stripe',$4,'invoice.paid') ON CONFLICT DO NOTHING RETURNING event_id",[p.organisation_id,p.merchant_seller_id,e.account,e.eventId]);if(!event.rowCount)throw Error('settlement_conflict');
 const start=new Date(e.start*1000),end=new Date(e.end*1000);
 await c.query('INSERT INTO reseller_membership_receipts VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[...scope,p.id,e.invoiceId,e.paymentId,start,end,e.amountMinor,p.currency]);
 // Add paid days to any already purchased membership, never shorten a paid term.
 // Use invoice service-period start, not receipt time, to avoid gifting days on delayed webhook replay.
 await c.query("UPDATE reseller_agreements SET paid_through=greatest(coalesce(paid_through,$3::timestamptz),$3::timestamptz)+($4::integer*interval '1 day'),status=CASE WHEN status='pending' THEN 'active' ELSE status END WHERE organisation_id=$1 AND seller_id=$2",[...scope,start,p.amount]);
 await c.query("UPDATE reseller_funding_purchases SET state='settled',external_payment_id=coalesce(external_payment_id,$4),settled_at=coalesce(settled_at,now()) WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,p.id,e.paymentId]);
 await c.query("UPDATE reseller_membership_contracts SET status='active',last_period_end=$4 WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3",[...scope,p.id,end]);
 await c.query("INSERT INTO audit_events(organisation_id,id,action,metadata) VALUES($1,$2,'reseller.membership_invoice_settled',$3)",[scope[0],randomUUID(),JSON.stringify({sellerId:scope[1],checkoutId:p.id,invoiceId:e.invoiceId})]);await c.query('COMMIT');return {status:'membership_settled'} as const;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function cancelMembershipRecurring(a:Actor,id:string,key:string,fetcher:typeof fetch=fetch){
 if(process.env.ENABLE_STRIPE_TEST_CHECKOUT!=='true')throw Error('forbidden');
 const r=await pool.query("SELECT c.external_subscription_id,m.external_account_id FROM reseller_membership_contracts c JOIN reseller_funding_purchases p ON (p.organisation_id,p.seller_id,p.id)=(c.organisation_id,c.seller_id,c.checkout_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.merchant_seller_id,p.merchant_id) JOIN memberships u ON (u.organisation_id,u.seller_id)=(c.organisation_id,c.seller_id) WHERE c.organisation_id=$1 AND c.seller_id=$2 AND c.checkout_id=$3 AND u.user_id=$4 AND u.role='reseller' AND c.status<>'ended' AND c.external_subscription_id IS NOT NULL AND m.provider='stripe' AND m.test_mode",[a.organisationId,a.sellerId,id,a.userId]);if(!r.rowCount)throw Error('recurring_not_found');
 await cancelStripeRecurring(key,r.rows[0].external_account_id,r.rows[0].external_subscription_id,fetcher);await pool.query('UPDATE reseller_membership_contracts SET cancel_at_end=true WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3',[a.organisationId,a.sellerId,id]);
}

// Wholesale prices are locked for a purchased period and recalculated at renewal: when the administrator
// publishes a new membership offer price, upcoming invoices move to it from the next period boundary.
// Never retroactive; currency or term changes are not applied automatically and raise a notice instead.
export async function repriceMembershipContracts(key:string,fetcher:typeof fetch=fetch){
 const rows=await pool.query(`SELECT c.organisation_id,c.seller_id,c.checkout_id,c.external_subscription_id,c.last_period_end,p.amount AS days,p.currency,p.price_minor AS purchased_price,m.external_account_id,
   (SELECT o.price_minor FROM reseller_funding_offers o WHERE o.organisation_id=c.organisation_id AND o.seller_id=c.seller_id AND o.kind='membership' AND o.active) AS offer_price,
   (SELECT o.currency FROM reseller_funding_offers o WHERE o.organisation_id=c.organisation_id AND o.seller_id=c.seller_id AND o.kind='membership' AND o.active) AS offer_currency,
   (SELECT o.amount FROM reseller_funding_offers o WHERE o.organisation_id=c.organisation_id AND o.seller_id=c.seller_id AND o.kind='membership' AND o.active) AS offer_days
  FROM reseller_membership_contracts c JOIN reseller_funding_purchases p ON (p.organisation_id,p.seller_id,p.id)=(c.organisation_id,c.seller_id,c.checkout_id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.merchant_seller_id,p.merchant_id)
  WHERE c.status='active' AND NOT c.cancel_at_end AND c.external_subscription_id IS NOT NULL AND c.last_period_end IS NOT NULL AND m.test_mode`);
 let n=0;
 for(const r of rows.rows){
  const scope=[r.organisation_id,r.seller_id];if(r.offer_price==null)continue;
  const current=Number((await pool.query("SELECT price_minor FROM membership_price_schedule WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3 AND state='applied' ORDER BY effective_from DESC LIMIT 1",[...scope,r.checkout_id])).rows[0]?.price_minor??r.purchased_price);
  const target=Number(r.offer_price);
  if(r.offer_currency!==r.currency||Number(r.offer_days)!==Number(r.days)){
   await pool.query("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,kind,message,event_key) VALUES($1,$2,gen_random_uuid(),'staff','repricing','The membership price changed in a currency or term that cannot be applied to your current subscription automatically. Your current price continues until you renew on the new terms.',$3) ON CONFLICT DO NOTHING",[...scope,'reprice-blocked:'+r.checkout_id+':'+r.offer_price]);continue;}
  if(target===current)continue;
  const effective=new Date(r.last_period_end);
  try{
   await pool.query("INSERT INTO membership_price_schedule(organisation_id,seller_id,checkout_id,effective_from,price_minor,currency) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(organisation_id,seller_id,checkout_id,effective_from) DO UPDATE SET price_minor=excluded.price_minor,state='pending',applied_at=NULL WHERE membership_price_schedule.price_minor<>excluded.price_minor",[...scope,r.checkout_id,effective,target,r.currency]);
   await repriceStripeSubscription(key,r.external_account_id,r.external_subscription_id,{amountMinor:target,currency:r.currency,intervalDays:Number(r.days)},fetcher);
   await pool.query("UPDATE membership_price_schedule SET state='applied',applied_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3 AND effective_from=$4 AND price_minor=$5",[...scope,r.checkout_id,effective,target]);
   await pool.query("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,kind,message,event_key) VALUES($1,$2,gen_random_uuid(),'staff','repricing',$3,$4) ON CONFLICT DO NOTHING",[...scope,'Your membership renews at a new price from your next period ('+(target/100).toFixed(2)+' '+r.currency+'). The current paid period is unchanged.','reprice:'+r.checkout_id+':'+target]);
   await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,NULL,'reseller.membership_repriced',$3)",[r.organisation_id,randomUUID(),JSON.stringify({sellerId:r.seller_id,checkoutId:r.checkout_id,price:target})]);
   n++;
  }catch{console.warn('Membership repricing requires retry or review');}
 }
 return n;
}
