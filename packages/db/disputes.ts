import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './connection.ts';
import {parseStripeDispute,parsePayPalDispute,nextState,isFinal,type DisputeEvidence,type DisputeState} from '../domain/disputes.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const reconcile=(c:PoolClient,org:string,seller:string,sub:string,key:string)=>c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[org,seller,randomUUID(),key,JSON.stringify({subscriptionId:sub})]);
async function setHold(c:PoolClient,org:string,seller:string,sub:string,key:string,on:boolean,reason:string){
 if(on)await c.query("INSERT INTO subscription_access_holds(organisation_id,seller_id,subscription_id,source,source_key,reason) VALUES($1,$2,$3,'dispute',$4,$5) ON CONFLICT(organisation_id,seller_id,subscription_id,source,source_key) DO UPDATE SET released_at=NULL,reason=excluded.reason",[org,seller,sub,key,reason]);
 else await c.query("UPDATE subscription_access_holds SET released_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND source='dispute' AND source_key=$4 AND released_at IS NULL",[org,seller,sub,key]);
 await c.query("UPDATE desired_access SET delivery_state='pending',updated_at=now()-interval '2 minutes' WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",[org,seller,sub]);
}
// Applies a verified dispute event: records it, pauses access while it is open (unless the seller chose not to), restores access if won, and ends access if lost.
export async function applyDispute(e:DisputeEvidence){
 const c=await pool.connect();try{await c.query('BEGIN');
  const m=await c.query("SELECT organisation_id,seller_id FROM merchant_accounts WHERE provider=$1 AND external_account_id=$2 AND test_mode",[e.provider,e.account]);if(m.rowCount!==1){await c.query('COMMIT');return {status:'ignored'} as const;}
  const scope=[m.rows[0].organisation_id,m.rows[0].seller_id];
  const p=await c.query("SELECT p.id,p.amount_minor,p.currency,q.subscription_id FROM payment_transactions p JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.id)=(p.organisation_id,p.seller_id,p.checkout_id) JOIN merchant_accounts mm ON (mm.organisation_id,mm.seller_id,mm.id)=(p.organisation_id,p.seller_id,p.merchant_id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND mm.provider=$3 AND p.external_payment_id=$4",[...scope,e.provider,e.paymentId]);
  if(!p.rowCount){await c.query('COMMIT');return {status:'ignored'} as const;} // a sale made outside PlixFen on the same processor account
  const payment=p.rows[0];if(e.currency!==payment.currency||e.amountMinor>Number(payment.amount_minor))throw Error('settlement_mismatch');
  const ev=await c.query("INSERT INTO payment_events(organisation_id,seller_id,merchant_ref,provider,event_id,kind) VALUES($1,$2,$3,$4,$5,'dispute') ON CONFLICT DO NOTHING RETURNING event_id",[...scope,e.account,e.provider,e.eventId]);
  if(!ev.rowCount){await c.query('COMMIT');return {status:'dispute_duplicate'} as const;}
  const sub=payment.subscription_id as string|null;
  const prior=await c.query('SELECT id,state,access_held FROM payment_disputes WHERE organisation_id=$1 AND provider=$2 AND external_id=$3 FOR UPDATE',[scope[0],e.provider,e.externalId]);
  const state=nextState((prior.rows[0]?.state as DisputeState|undefined)??null,e.state);let id:string,held=Boolean(prior.rows[0]?.access_held);
  if(prior.rowCount){id=prior.rows[0].id;await c.query("UPDATE payment_disputes SET state=$2,reason=CASE WHEN $3<>'' THEN $3 ELSE reason END,evidence_due_at=coalesce($4,evidence_due_at),closed_at=CASE WHEN $5 THEN coalesce(closed_at,now()) ELSE closed_at END WHERE id=$1 AND organisation_id=$6",[id,state,e.reason,e.dueBy,isFinal(state),scope[0]]);}
  else{id=randomUUID();await c.query('INSERT INTO payment_disputes(organisation_id,seller_id,id,payment_id,subscription_id,provider,external_id,reason,state,amount_minor,currency,evidence_due_at,closed_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',[...scope,id,payment.id,sub,e.provider,e.externalId,e.reason,state,e.amountMinor,e.currency,e.dueBy,isFinal(state)?new Date():null]);}
  if(sub){
   const settings=await c.query('SELECT suspend_on_open FROM dispute_settings WHERE organisation_id=$1 AND seller_id=$2',scope);const suspend=settings.rows[0]?.suspend_on_open??true;
   if(!isFinal(state)&&suspend&&!held){await setHold(c,scope[0],scope[1],sub,e.externalId,true,'Payment dispute open');held=true;await reconcile(c,scope[0],scope[1],sub,'dispute-open:'+id);}
   else if((state==='won'||state==='closed')&&held){await setHold(c,scope[0],scope[1],sub,e.externalId,false,'');held=false;await reconcile(c,scope[0],scope[1],sub,'dispute-release:'+id+':'+state);}
   else if(state==='lost'){
    // The money is gone: access ends now and stays paused.
    await c.query("UPDATE commercial_subscriptions SET period_end=LEAST(period_end,greatest(now(),period_start+interval '1 millisecond')),state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state IN ('paid','trial')",[...scope,sub]);
    if(!held){await setHold(c,scope[0],scope[1],sub,e.externalId,true,'Payment dispute lost');held=true;}await reconcile(c,scope[0],scope[1],sub,'dispute-lost:'+id);
   }
   await c.query('UPDATE payment_disputes SET access_held=$2 WHERE id=$1 AND organisation_id=$3',[id,held,scope[0]]);
  }
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,NULL,'payment.dispute',$3)",[scope[0],randomUUID(),JSON.stringify({provider:e.provider,state})]);
  await c.query('COMMIT');return {status:'dispute_recorded',state} as const;
 }catch(err){await c.query('ROLLBACK').catch(()=>{});throw err;}finally{c.release();}
}
// Stripe webhook entry (same signature rules as every other Stripe event). Returns null for events that are not disputes.
export async function recordStripeDispute(raw:Buffer,signature:string,secret:string,nowSeconds?:number){const e=parseStripeDispute(raw,signature,secret,nowSeconds);return e?applyDispute(e):null;}
export async function recordPayPalDispute(account:string,event:unknown){const e=parsePayPalDispute(event,account);return e?applyDispute(e):null;}
export async function disputeSettings(a:Actor){return {suspendOnOpen:(await pool.query('SELECT suspend_on_open FROM dispute_settings WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId])).rows[0]?.suspend_on_open??true};}
export async function setDisputeSettings(a:Actor,suspendOnOpen:boolean){
 if(!(await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');
 await pool.query('INSERT INTO dispute_settings(organisation_id,seller_id,suspend_on_open) VALUES($1,$2,$3) ON CONFLICT(organisation_id,seller_id) DO UPDATE SET suspend_on_open=excluded.suspend_on_open,updated_at=now()',[a.organisationId,a.sellerId,suspendOnOpen]);
}
export type DisputeRow={id:string;provider:string;state:DisputeState;reason:string;amountMinor:number;currency:string;dueAt:Date|null;openedAt:Date;closedAt:Date|null;customer:string|null};
export async function listDisputes(a:Actor,limit=50):Promise<DisputeRow[]>{
 const r=await pool.query("SELECT d.id,d.provider,d.state,d.reason,d.amount_minor,d.currency,d.evidence_due_at,d.opened_at,d.closed_at,c.display_name FROM payment_disputes d LEFT JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.id)=(d.organisation_id,d.seller_id,d.subscription_id) LEFT JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(s.organisation_id,s.seller_id,s.customer_id) WHERE d.organisation_id=$1 AND d.seller_id=$2 ORDER BY (d.state IN ('open','under_review')) DESC,d.opened_at DESC LIMIT $3",[a.organisationId,a.sellerId,limit]);
 return r.rows.map(x=>({id:x.id,provider:x.provider,state:x.state,reason:x.reason,amountMinor:Number(x.amount_minor),currency:x.currency,dueAt:x.evidence_due_at,openedAt:x.opened_at,closedAt:x.closed_at,customer:x.display_name}));
}
