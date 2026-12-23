import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './connection.ts';
import {catalogue,build} from './storefront.ts';
import {requireCapacity} from './capacity.ts';
import {isKind,isMethod,parseDays,parseAmount,grantWindow,type GrantKind,type Method} from '../domain/manual-access.ts';
import {isSupportedCurrency} from '../domain/currency.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export type GrantInput={customerId:string;versionId:string;serverId:string;days:string;kind:string;method:string;amount:string;currency:string;note:string};
const requireAdmin=async(c:Pick<PoolClient,'query'>,a:Actor)=>{if(!(await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');};
// What an administrator can grant: sellable plan + location pairs.
export async function grantOptions(a:Actor){
 const c=await pool.connect();try{const data=await catalogue(c,a);const out:{versionId:string;serverId:string;label:string;currency:string;priceMinor:number}[]=[];
  for(const p of Object.values(build(a,data)).flat())for(const l of p.locations)out.push({versionId:p.id,serverId:l.serverId,label:p.name+' · '+l.label,currency:p.currency,priceMinor:p.priceMinor});return out;
 }finally{c.release();}
}
// Adds days to the customer's subscription for that plan and location (or starts one) and records the grant. Everything downstream (provisioning, expiry,
// holds, capacity) then works exactly as for a paid customer.
// `sourceExceptionId` ties the grant to the payment it repairs (one grant per payment, enforced by the database).
export type GrantOptions={sourceExceptionId?:string};
export async function grantAccess(a:Actor,f:GrantInput){
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');const out=await grantAccessInTx(c,a,f);await c.query('COMMIT');return out;}
 catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
// Does the whole grant inside a transaction the caller owns (opened SERIALIZABLE), so a larger operation such as a payment repair can commit or fail as one unit.
export async function grantAccessInTx(c:PoolClient,a:Actor,f:GrantInput,opts:GrantOptions={}){
 if(!isKind(f.kind))throw Error('invalid_form');const kind:GrantKind=f.kind;
 const days=parseDays(f.days);let amount=0,currency:string|null=null,method:Method|null=null;
 if(kind==='payment'){if(!isMethod(f.method)||!isSupportedCurrency(f.currency))throw Error('invalid_form');method=f.method;amount=parseAmount(f.amount);currency=f.currency;}
 if(f.note.length>200)throw Error('invalid_form');
 {await requireAdmin(c,a);
  const cust=await c.query('SELECT 1 FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[a.organisationId,a.sellerId,f.customerId]);if(!cust.rowCount)throw Error('customer_not_found');
  const data=await catalogue(c,a),product=Object.values(build(a,data)).flat().find(p=>p.id===f.versionId&&p.locations.some(l=>l.serverId===f.serverId));if(!product)throw Error('plan_not_available');
  await requireCapacity(c,a.organisationId,f.serverId,a.sellerId,f.customerId);
  const existing=await c.query("SELECT id,period_end,state FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND version_id=$4 AND server_id=$5 AND state IN ('paid','expired') ORDER BY period_end DESC LIMIT 1 FOR UPDATE",[a.organisationId,a.sellerId,f.customerId,f.versionId,f.serverId]);
  let sub:string,end:Date,start:Date;
  if(existing.rowCount){sub=existing.rows[0].id;
   // A card subscription renews itself; adding days by hand on top of it would double-count.
   if((await c.query("SELECT 1 FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND status IN ('active','past_due','awaiting_payment')",[a.organisationId,a.sellerId,sub])).rowCount)throw Error('recurring_active');
   const w=grantWindow(new Date(existing.rows[0].period_end),days);start=w.start;end=w.end;
   await c.query("UPDATE commercial_subscriptions SET state='paid',period_end=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[a.organisationId,a.sellerId,sub,end]);
  }else{sub=randomUUID();const w=grantWindow(null,days);start=w.start;end=w.end;
   await c.query("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) SELECT $1,$2,$3,$4,v.id,v.provider,$6,'paid',$7,$8,$9,$10 FROM plan_versions v WHERE v.organisation_id=$1 AND v.seller_id=$2 AND v.id=$5",[a.organisationId,a.sellerId,sub,f.customerId,f.versionId,f.serverId,start,end,product.priceMinor,product.currency]);
  }
  const id=randomUUID();
  await c.query('INSERT INTO manual_grants(organisation_id,seller_id,id,customer_id,subscription_id,kind,method,days,starts_at,ends_at,amount_minor,currency,note,recorded_by,source_exception_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)',[a.organisationId,a.sellerId,id,f.customerId,sub,kind,method,days,start,end,amount,currency,f.note.trim(),a.userId,opts.sourceExceptionId??null]);
  await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[a.organisationId,a.sellerId,randomUUID(),'manual-grant:'+id,JSON.stringify({subscriptionId:sub})]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'access.manual_grant',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({grantId:id,kind,days})]);
  return {id,subscriptionId:sub,endsAt:end};
 }
}
// Free days given by the platform itself (refer a friend), inside a SERIALIZABLE transaction the caller owns. They go on the plan the customer has, or had last. Returns false when
// they have to wait: no plan yet, a card subscription that renews by itself (its dates belong to the processor), a server move in progress, or a full server.
export async function grantRewardInTx(c:PoolClient,a:{organisationId:string;sellerId:string},customerId:string,days:number,note:string){
 const p=[a.organisationId,a.sellerId];
 if((await c.query("SELECT 1 FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND status IN ('active','past_due','awaiting_payment')",[...p,customerId])).rowCount)return false;
 const sub=(await c.query("SELECT s.id,s.period_end,s.server_id FROM commercial_subscriptions s JOIN customer_accounts a ON (a.organisation_id,a.seller_id,a.id)=(s.organisation_id,s.seller_id,s.customer_id) AND a.email NOT LIKE '%@deleted.invalid' WHERE s.organisation_id=$1 AND s.seller_id=$2 AND s.customer_id=$3 AND s.state IN ('paid','expired') ORDER BY s.period_end DESC,s.id LIMIT 1 FOR UPDATE OF s",[...p,customerId])).rows[0];if(!sub)return false;
 if((await c.query("SELECT 1 FROM migration_executions WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state NOT IN ('completed','rolled_back','recovered')",[...p,sub.id])).rowCount)return false;
 try{await requireCapacity(c,a.organisationId,sub.server_id,a.sellerId,customerId);}catch(e){if(e instanceof Error&&['server_capacity_exhausted','capacity_not_configured'].includes(e.message))return false;throw e;}
 const w=grantWindow(new Date(sub.period_end),days),id=randomUUID();
 await c.query("UPDATE commercial_subscriptions SET state='paid',period_end=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...p,sub.id,w.end]);
 await c.query("INSERT INTO manual_grants(organisation_id,seller_id,id,customer_id,subscription_id,kind,days,starts_at,ends_at,note) VALUES($1,$2,$3,$4,$5,'comp',$6,$7,$8,$9)",[...p,id,customerId,sub.id,days,w.start,w.end,note]);
 await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[...p,randomUUID(),'manual-grant:'+id,JSON.stringify({subscriptionId:sub.id})]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,NULL,'access.referral_days',$3)",[a.organisationId,randomUUID(),JSON.stringify({grantId:id,days})]);
 return true;
}
// Undo the most recent grant on a subscription: its days come off the end date and its money drops out of the totals.
export async function voidGrant(a:Actor,id:string){
 const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,a);
  const g=await c.query('SELECT * FROM manual_grants WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND voided_at IS NULL FOR UPDATE',[a.organisationId,a.sellerId,id]);if(!g.rowCount)throw Error('grant_not_found');
  const row=g.rows[0];const sub=await c.query('SELECT period_end,period_start FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[a.organisationId,a.sellerId,row.subscription_id]);
  const later=await c.query('SELECT 1 FROM manual_grants WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND voided_at IS NULL AND id<>$4 AND created_at>$5',[a.organisationId,a.sellerId,row.subscription_id,id,row.created_at]);
  const paid=await c.query('SELECT 1 FROM paid_value_intervals WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND ends_at>$4',[a.organisationId,a.sellerId,row.subscription_id,row.starts_at]);
  if(later.rowCount||paid.rowCount)throw Error('grant_not_latest');
  // The subscription goes back to where it ended before this grant (even if that is already past: then access ends now).
  await c.query("UPDATE commercial_subscriptions SET period_end=GREATEST($4::timestamptz,period_start+interval '1 millisecond'),state=CASE WHEN GREATEST($4::timestamptz,period_start+interval '1 millisecond')>now() THEN 'paid' ELSE 'expired' END WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[a.organisationId,a.sellerId,row.subscription_id,row.starts_at]);
  await c.query('UPDATE manual_grants SET voided_at=now(),voided_by=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[a.organisationId,a.sellerId,id,a.userId]);
  await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[a.organisationId,a.sellerId,randomUUID(),'manual-void:'+id,JSON.stringify({subscriptionId:row.subscription_id})]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'access.manual_void',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({grantId:id})]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export type GrantRow={id:string;customer:string;email:string;kind:GrantKind;method:Method|null;days:number;endsAt:Date;amountMinor:number;currency:string|null;note:string;createdAt:Date;voidedAt:Date|null};
export async function listGrants(a:Actor,limit=50):Promise<GrantRow[]>{
 const r=await pool.query("SELECT g.id,c.display_name,c.email,g.kind,g.method,g.days,g.ends_at,g.amount_minor,g.currency,g.note,g.created_at,g.voided_at FROM manual_grants g JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(g.organisation_id,g.seller_id,g.customer_id) WHERE g.organisation_id=$1 AND g.seller_id=$2 AND g.kind<>'import' ORDER BY g.created_at DESC,g.id LIMIT $3",[a.organisationId,a.sellerId,limit]);
 return r.rows.map(x=>({id:x.id,customer:x.display_name,email:x.email,kind:x.kind,method:x.method,days:x.days,endsAt:x.ends_at,amountMinor:Number(x.amount_minor),currency:x.currency,note:x.note,createdAt:x.created_at,voidedAt:x.voided_at}));
}
