import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {parseStripeSettlement,createStripeTestCheckout,verifyStripeTestMerchant} from '../domain/stripe-checkout.ts';
import {catalogue,build} from './storefront.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
export async function prepareTestCheckout(s:Scope,version:string,server:string){
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
 const membership=await c.query("SELECT l.customer_id FROM customer_user_links l JOIN memberships m USING(organisation_id,seller_id,user_id) WHERE l.organisation_id=$1 AND l.seller_id=$2 AND l.user_id=$3 AND m.role='customer'",[s.organisationId,s.sellerId,s.userId]);if(!membership.rowCount)throw Error('not_found');
 const data=await catalogue(c,s);if(data.reseller)throw Error('reseller_settlement_not_enabled');
 const product=Object.values(build(s,data)).flat().find(p=>p.id===version&&p.locations.some(l=>l.serverId===server));
 if(!product||product.billing!=='one_time'||product.priceMinor<=0)throw Error('checkout_ineligible');
 const target=await c.query('SELECT 1 FROM media_servers WHERE organisation_id=$1 AND id=$2 AND sandbox_only',[s.organisationId,server]);if(!target.rowCount)throw Error('checkout_ineligible');
 const merchant=await c.query("SELECT id,external_account_id FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND provider='stripe' AND test_mode AND status='verified'",[s.organisationId,s.sellerId]);if(merchant.rowCount!==1)throw Error('merchant_not_configured');
 const customer=membership.rows[0].customer_id,id=randomUUID();
 await c.query("UPDATE checkout_intents SET state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND state='pending' AND expires_at<=now() AND external_session_id IS NULL",[s.organisationId,s.sellerId,customer]);
 const inserted=await c.query("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,expires_at) SELECT $1,$2,$3,$4,$5,v.id,$7,v.provider,$8,$9,$10,$11,now()+interval '30 minutes' FROM plan_versions v WHERE v.organisation_id=$1 AND v.seller_id=$2 AND v.id=$6 ON CONFLICT(organisation_id,seller_id,customer_id,version_id,server_id) WHERE state='pending' DO NOTHING RETURNING id",[s.organisationId,s.sellerId,id,customer,merchant.rows[0].id,version,server,product.name,product.priceMinor,product.currency,product.durationDays]);
 if(!inserted.rowCount)throw Error('checkout_already_pending');
 await c.query('COMMIT');return {id,name:product.name,amountMinor:product.priceMinor,currency:product.currency,account:merchant.rows[0].external_account_id};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function openTestCheckout(s:Scope,id:string,config:{key:string;publicOrigin:string},fetcher:typeof fetch=fetch){
 const r=await pool.query("SELECT q.*,m.external_account_id FROM checkout_intents q JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(q.organisation_id,q.seller_id,q.merchant_id) JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(q.organisation_id,q.seller_id,q.customer_id) WHERE q.organisation_id=$1 AND q.seller_id=$2 AND q.id=$3 AND l.user_id=$4 AND q.state='pending' AND q.expires_at>now() AND m.provider='stripe' AND m.test_mode AND m.status='verified'",[s.organisationId,s.sellerId,id,s.userId]);
 if(!r.rowCount)throw Error('checkout_not_found');const q=r.rows[0];const session=await createStripeTestCheckout({key:config.key,publicOrigin:config.publicOrigin,account:q.external_account_id,checkoutId:id,name:q.name,amountMinor:Number(q.price_minor),currency:q.currency},fetcher);
 const update=await pool.query("UPDATE checkout_intents SET external_session_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending' AND (external_session_id IS NULL OR external_session_id=$4)",[s.organisationId,s.sellerId,id,session.id]);if(update.rowCount!==1)throw Error('checkout_state_conflict');return session;
}
// Deliberately sandbox-only. No public handler or live merchant activation.
export async function settleStripeTestWebhook(raw:Buffer,signature:string,secret:string,nowSeconds?:number){
 const evidence=parseStripeSettlement(raw,signature,secret,nowSeconds);if(!evidence)return {status:'ignored'} as const;
 const c=await pool.connect();try{await c.query('BEGIN');
 const merchants=await c.query("SELECT * FROM merchant_accounts WHERE provider='stripe' AND external_account_id=$1 AND test_mode AND status='verified'",[evidence.account]);if(merchants.rowCount!==1)throw Error('merchant_not_configured');
 const m=merchants.rows[0],scope=[m.organisation_id,m.seller_id];
 const r=await c.query('SELECT * FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND merchant_id=$4 FOR UPDATE',[...scope,evidence.checkoutId,m.id]);if(!r.rowCount)throw Error('checkout_not_found');const q=r.rows[0];
 if(q.external_session_id!==evidence.sessionId||Number(q.price_minor)!==evidence.amountMinor||q.currency!==evidence.currency)throw Error('settlement_mismatch');
 const existing=await c.query('SELECT external_payment_id FROM payment_transactions WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3',[...scope,q.id]);
 if(existing.rowCount){if(existing.rows[0].external_payment_id!==evidence.paymentId||q.state!=='settled')throw Error('settlement_conflict');await c.query('COMMIT');return {status:'duplicate',subscriptionId:q.subscription_id} as const;}
 if(q.state!=='pending')throw Error('settlement_requires_review');
 const payment=randomUUID(),sub=randomUUID(),job=randomUUID();
 const event=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,'stripe',$4,$5) ON CONFLICT DO NOTHING RETURNING event_id",[...scope,m.external_account_id,evidence.eventId,evidence.kind]);if(!event.rowCount)throw Error('settlement_event_conflict');
 await c.query('INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[...scope,payment,m.id,q.id,evidence.paymentId,q.price_minor,q.currency]);
 await c.query("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,'paid',now(),now()+($8::integer*interval '1 day'),$9,$10)",[...scope,sub,q.customer_id,q.version_id,q.provider,q.server_id,q.duration_days,q.price_minor,q.currency]);
 await c.query('INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) SELECT $1,$2,$3,id,$4,period_start,period_end,price_minor,currency FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$5',[...scope,randomUUID(),payment,sub]);
 await c.query("UPDATE checkout_intents SET state='settled',subscription_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,q.id,sub]);
 await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[...scope,job,'sandbox-payment:'+payment,JSON.stringify({subscriptionId:sub,testMode:true})]);
 await c.query('COMMIT');return {status:'settled',subscriptionId:sub} as const;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

export async function configureStripeTestMerchant(scope:Scope,account:string,key:string,fetcher:typeof fetch=fetch){
 const verified=await verifyStripeTestMerchant(key,account,fetcher);const c=await pool.connect();try{await c.query('BEGIN');
 const actor=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[scope.organisationId,scope.sellerId,scope.userId]);if(!actor.rowCount)throw Error('merchant_not_verified');
 const current=await c.query("SELECT id,external_account_id FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND provider='stripe' AND test_mode FOR UPDATE",[scope.organisationId,scope.sellerId]);
 if(current.rowCount&&current.rows[0].external_account_id!==verified.id)throw Error('merchant_conflict');
 const id=current.rows[0]?.id??randomUUID();
 const r=await c.query("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified') ON CONFLICT(provider,external_account_id,test_mode) DO UPDATE SET status='verified' WHERE merchant_accounts.organisation_id=excluded.organisation_id AND merchant_accounts.seller_id=excluded.seller_id RETURNING id",[scope.organisationId,scope.sellerId,id,verified.id]);if(!r.rowCount)throw Error('merchant_conflict');
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'merchant.test_verified',$4)",[scope.organisationId,randomUUID(),scope.userId,JSON.stringify({merchantId:id})]);await c.query('COMMIT');return id;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
