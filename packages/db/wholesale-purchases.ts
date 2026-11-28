import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {createStripeTestCheckout,type StripeEvidence} from '../domain/stripe-checkout.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const enabled=()=>process.env.ENABLE_STRIPE_TEST_CHECKOUT==='true';
export async function saveFundingOffer(a:Actor,target:string,kind:string,amount:number,price:number,currency:string){
 if(!enabled()||!['credits','membership'].includes(kind)||!Number.isSafeInteger(amount)||amount<1||amount>(kind==='membership'?3650:100000000)||!Number.isSafeInteger(price)||price<50||price>100000000||!['GBP','USD','EUR'].includes(currency))throw Error('invalid_form');
 const c=await pool.connect();try{await c.query('BEGIN');
 const admin=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[a.organisationId,a.sellerId,a.userId]);if(!admin.rowCount)throw Error('forbidden');
 const agreement=await c.query('SELECT mode FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',[a.organisationId,target]);if(agreement.rows[0]?.mode!==kind)throw Error('invalid_form');
 // Keep previous offers for pending purchases, but replace the public offer.
 await c.query('UPDATE reseller_funding_offers SET active=false WHERE organisation_id=$1 AND seller_id=$2 AND kind=$3',[a.organisationId,target,kind]);
 const id=randomUUID();await c.query('INSERT INTO reseller_funding_offers(organisation_id,seller_id,id,kind,amount,price_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7)',[a.organisationId,target,id,kind,amount,price,currency]);await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'reseller.funding_offer_saved',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({sellerId:target,offerId:id})]);await c.query('COMMIT');return id;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function fundingOffers(a:Actor){
 if(!enabled())return {offers:[],pending:[]};
 const args=[a.organisationId,a.sellerId,a.userId];
 const offers=await pool.query("SELECT o.* FROM reseller_funding_offers o JOIN memberships m USING(organisation_id,seller_id) JOIN reseller_agreements r USING(organisation_id,seller_id) WHERE o.organisation_id=$1 AND o.seller_id=$2 AND m.user_id=$3 AND m.role='reseller' AND o.active AND r.mode=o.kind AND r.status IN ('active','pending') AND r.manual_suspended_at IS NULL",args);
 const pending=await pool.query("SELECT p.id,p.kind,p.amount,p.price_minor,p.currency,p.expires_at FROM reseller_funding_purchases p JOIN memberships m USING(organisation_id,seller_id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND m.user_id=$3 AND m.role='reseller' AND p.state='pending' ORDER BY p.created_at DESC LIMIT 20",args);return {offers:offers.rows,pending:pending.rows};
}
export async function prepareFundingPurchase(a:Actor,offer:string){
 if(!enabled())throw Error('forbidden');const c=await pool.connect();try{await c.query('BEGIN');
 const r=await c.query("SELECT o.* FROM reseller_funding_offers o JOIN memberships m USING(organisation_id,seller_id) JOIN reseller_agreements r USING(organisation_id,seller_id) WHERE o.organisation_id=$1 AND o.seller_id=$2 AND m.user_id=$3 AND m.role='reseller' AND o.id=$4 AND o.active AND r.mode=o.kind AND r.status IN ('active','pending') AND r.manual_suspended_at IS NULL FOR UPDATE OF r,o",[a.organisationId,a.sellerId,a.userId,offer]);if(!r.rowCount)throw Error('invalid_form');
 const merchant=await c.query("SELECT m.id,m.seller_id FROM merchant_accounts m JOIN sellers s ON (s.organisation_id,s.id)=(m.organisation_id,m.seller_id) WHERE m.organisation_id=$1 AND s.kind='admin' AND m.provider='stripe' AND m.test_mode AND m.status='verified'",[a.organisationId]);if(merchant.rowCount!==1)throw Error('merchant_not_configured');const o=r.rows[0],m=merchant.rows[0],id=randomUUID();
 await c.query("UPDATE reseller_funding_purchases SET state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND state='pending' AND launch_started_at IS NULL AND expires_at<=now()",[a.organisationId,a.sellerId]);
 const inserted=await c.query("INSERT INTO reseller_funding_purchases(organisation_id,seller_id,id,offer_id,merchant_seller_id,merchant_id,kind,amount,price_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING id",[a.organisationId,a.sellerId,id,offer,m.seller_id,m.id,o.kind,o.amount,o.price_minor,o.currency]);if(!inserted.rowCount)throw Error('checkout_already_pending');await c.query('COMMIT');return id;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function launchFundingPurchase(a:Actor,id:string,config:{key:string;publicOrigin:string},fetcher:typeof fetch=fetch){
 if(!enabled())throw Error('forbidden');
 const r=await pool.query("UPDATE reseller_funding_purchases p SET launch_started_at=coalesce(p.launch_started_at,now()) FROM merchant_accounts m,memberships u WHERE (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.merchant_seller_id,p.merchant_id) AND (u.organisation_id,u.seller_id)=(p.organisation_id,p.seller_id) AND p.organisation_id=$1 AND p.seller_id=$2 AND u.user_id=$3 AND u.role='reseller' AND p.id=$4 AND p.state='pending' AND p.expires_at>now() AND m.provider='stripe' AND m.test_mode AND m.status='verified' RETURNING p.*,m.external_account_id",[a.organisationId,a.sellerId,a.userId,id]);if(!r.rowCount)throw Error('checkout_not_found');const q=r.rows[0];
 const session=await createStripeTestCheckout({...config,account:q.external_account_id,checkoutId:id,name:q.kind==='credits'?'Wholesale credit purchase':'Wholesale membership renewal',amountMinor:Number(q.price_minor),currency:q.currency},fetcher);
 const saved=await pool.query("UPDATE reseller_funding_purchases SET external_session_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='pending' AND (external_session_id IS NULL OR external_session_id=$4)",[a.organisationId,a.sellerId,id,session.id]);if(!saved.rowCount)throw Error('checkout_state_conflict');return session;
}
// Internal boundary: invoked only after signature validation.
export async function settleFundingPurchase(e:StripeEvidence){
 const c=await pool.connect();try{await c.query('BEGIN');
 const r=await c.query("SELECT p.*,m.external_account_id FROM reseller_funding_purchases p JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.merchant_seller_id,p.merchant_id) WHERE p.id=$1 AND m.provider='stripe' AND m.test_mode FOR UPDATE OF p",[e.checkoutId]);if(!r.rowCount){await c.query('COMMIT');return null;}const p=r.rows[0],args=[p.organisation_id,p.seller_id];
 if(p.external_account_id!==e.account||p.external_session_id!==e.sessionId||Number(p.price_minor)!==e.amountMinor||p.currency!==e.currency)throw Error('settlement_mismatch');
 if(p.state==='settled'){if(p.external_payment_id!==e.paymentId)throw Error('settlement_conflict');await c.query('COMMIT');return {status:'funding_duplicate'} as const;}if(p.state!=='pending')throw Error('settlement_requires_review');
 const a=await c.query('SELECT mode FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',args);if(a.rows[0]?.mode!==p.kind)throw Error('funding_conflict');
 const event=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,'stripe',$4,$5) ON CONFLICT DO NOTHING RETURNING event_id",[p.organisation_id,p.merchant_seller_id,e.account,e.eventId,e.kind]);if(!event.rowCount)throw Error('settlement_conflict');
 if(p.kind==='credits'){const wallet=await c.query('UPDATE credit_wallets SET balance_units=balance_units+$3 WHERE organisation_id=$1 AND seller_id=$2 RETURNING balance_units',[...args,p.amount]);if(!wallet.rowCount)throw Error('funding_conflict');await c.query("INSERT INTO credit_entries(organisation_id,seller_id,operation_key,delta_units,reason) VALUES($1,$2,$3,$4,'wholesale_purchase')",[...args,'wholesale:'+p.id,p.amount]);}
 else await c.query("UPDATE reseller_agreements SET paid_through=greatest(coalesce(paid_through,now()),now())+($3::integer*interval '1 day') WHERE organisation_id=$1 AND seller_id=$2",[...args,p.amount]);
 await c.query("UPDATE reseller_agreements SET status=CASE WHEN status='pending' THEN 'active' ELSE status END WHERE organisation_id=$1 AND seller_id=$2",args);
 await c.query("UPDATE reseller_funding_purchases SET state='settled',external_payment_id=$2,settled_at=now() WHERE id=$1",[p.id,e.paymentId]);await c.query("INSERT INTO audit_events(organisation_id,id,action,metadata) VALUES($1,$2,'reseller.wholesale_purchase_settled',$3)",[p.organisation_id,randomUUID(),JSON.stringify({sellerId:p.seller_id,purchaseId:p.id})]);await c.query('COMMIT');return {status:'funding_settled'} as const;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function expireFundingPurchase(e:{account:string;checkoutId:string;sessionId:string}){
 const r=await pool.query("UPDATE reseller_funding_purchases p SET state='expired' FROM merchant_accounts m WHERE (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.merchant_seller_id,p.merchant_id) AND m.provider='stripe' AND m.test_mode AND m.external_account_id=$1 AND p.id=$2 AND p.external_session_id=$3 AND p.state='pending' RETURNING p.id",[e.account,e.checkoutId,e.sessionId]);return Boolean(r.rowCount);
}
