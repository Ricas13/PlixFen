import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './connection.ts';
import {issueCredit} from './customer-credit.ts';
import {requireCapacity} from './capacity.ts';
import {reserveCheckoutFunding,reserveProportionalUpgrade} from './checkout-funding.ts';
import {catalogue,build} from './storefront.ts';
import {minChargeMinor} from '../domain/currency.ts';
import {changeTiming,multiPeriodUpgradeQuote} from '../domain/commercial.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
async function owned(c:PoolClient,s:Scope,id?:string,lock=false){
 const args=[s.organisationId,s.sellerId,s.userId,...(id?[id]:[])];
 const r=await c.query(`SELECT sub.*,v.name,v.streams,v.duration_days,v.billing,(SELECT rc.id FROM recurring_contracts rc WHERE (rc.organisation_id,rc.seller_id,rc.subscription_id)=(sub.organisation_id,sub.seller_id,sub.id) AND rc.status='active' AND NOT rc.cancel_at_end LIMIT 1) AS contract_id,ARRAY(SELECT group_id FROM plan_libraries pl WHERE (pl.organisation_id,pl.seller_id,pl.version_id)=(v.organisation_id,v.seller_id,v.id)) AS groups FROM commercial_subscriptions sub JOIN customer_user_links l USING(organisation_id,seller_id,customer_id) JOIN memberships m ON (m.organisation_id,m.seller_id,m.user_id)=(l.organisation_id,l.seller_id,l.user_id) JOIN sellers seller ON (seller.organisation_id,seller.id)=(sub.organisation_id,sub.seller_id) JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(sub.organisation_id,sub.seller_id,sub.version_id) JOIN media_servers server ON (server.organisation_id,server.id)=(sub.organisation_id,sub.server_id) WHERE sub.organisation_id=$1 AND sub.seller_id=$2 AND l.user_id=$3 AND m.role='customer' AND seller.kind IN ('admin','reseller') AND (v.billing='one_time' OR EXISTS(SELECT 1 FROM recurring_contracts rc2 WHERE (rc2.organisation_id,rc2.seller_id,rc2.subscription_id)=(sub.organisation_id,sub.seller_id,sub.id) AND rc2.status='active' AND NOT rc2.cancel_at_end)) AND server.sandbox_only AND sub.state IN ('paid','expired') AND EXISTS(SELECT 1 FROM checkout_intents q JOIN merchant_accounts ma ON (ma.organisation_id,ma.seller_id,ma.id)=(q.organisation_id,q.seller_id,q.merchant_id) WHERE (q.organisation_id,q.seller_id,q.subscription_id)=(sub.organisation_id,sub.seller_id,sub.id) AND q.state='settled' AND ma.test_mode)${id?' AND sub.id=$4':''}${lock?' FOR UPDATE OF sub':''}`,args);
 return r.rows;
}
async function choices(c:PoolClient,s:Scope,sub:any){
 const data=await catalogue(c,s);return Object.values(build(s,data)).flat().filter(p=>p.id!==sub.version_id&&p.billing===sub.billing&&(sub.billing==='one_time'||p.durationDays===sub.duration_days)&&p.currency===sub.currency&&p.priceMinor>0&&p.locations.some(l=>l.serverId===sub.server_id)).map(p=>({...p,timing:changeTiming({streams:sub.streams,libraryGroups:sub.groups},p)})).filter(p=>p.timing==='renewal'||(p.timing==='immediate_after_settlement'&&p.durationDays===sub.duration_days));
}
async function recurringOpen(c:PoolClient,s:Scope,contract:string|null){if(contract&&(await c.query("SELECT 1 FROM recurring_plan_changes WHERE organisation_id=$1 AND seller_id=$2 AND contract_id=$3 AND state IN ('pending','applied','revert_pending')",[s.organisationId,s.sellerId,contract])).rowCount)throw Error('scheduled_change_pending');}
async function pending(c:PoolClient,s:Scope,id:string){if((await c.query("SELECT 1 FROM migration_executions WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state NOT IN ('completed','rolled_back','recovered')",[s.organisationId,s.sellerId,id])).rowCount)throw Error('change_already_pending');const r=await c.query("SELECT 1 FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND state='pending' AND (extension_of=$3 OR change_subscription_id=$3)",[s.organisationId,s.sellerId,id]);if(r.rowCount)throw Error('change_already_pending');}
export async function planChangeChoices(s:Scope){
 const c=await pool.connect();try{const subs=await owned(c,s);return await Promise.all(subs.map(async sub=>{
 const scheduled=(await c.query("SELECT sc.target_version_id,v.name FROM scheduled_plan_changes sc JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(sc.organisation_id,sc.seller_id,sc.target_version_id) WHERE sc.organisation_id=$1 AND sc.seller_id=$2 AND sc.subscription_id=$3 AND sc.state='scheduled'",[s.organisationId,s.sellerId,sub.id])).rows[0];
 const recurringScheduled=sub.contract_id?(await c.query("SELECT ch.to_version_id,ch.new_name,ch.kind,ch.state FROM recurring_plan_changes ch WHERE ch.organisation_id=$1 AND ch.seller_id=$2 AND ch.contract_id=$3 AND ch.state IN ('pending','applied','revert_pending') ORDER BY ch.created_at DESC LIMIT 1",[s.organisationId,s.sellerId,sub.contract_id])).rows[0]:null;
 const expired=new Date(sub.period_end).getTime()<=Date.now();
 const open=scheduled?{version:String(scheduled.target_version_id),name:String(scheduled.name)}:recurringScheduled&&recurringScheduled.kind==='downgrade'&&recurringScheduled.state!=='revert_pending'?{version:String(recurringScheduled.to_version_id),name:String(recurringScheduled.new_name)}:null;
 return {id:String(sub.id),name:String(sub.name),expired,scheduled:open,choices:!expired&&!open&&!recurringScheduled?await choices(c,s,sub):[]};
 }));}finally{c.release();}
}
export async function scheduleDowngrade(s:Scope,id:string,target:string){
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');const sub=(await owned(c,s,id,true))[0];if(!sub||sub.state!=='paid'||new Date(sub.period_end).getTime()<=Date.now())throw Error('change_ineligible');await pending(c,s,id);await recurringOpen(c,s,sub.contract_id);
 const next=(await choices(c,s,sub)).find(p=>p.id===target&&p.timing==='renewal');if(!next)throw Error('change_ineligible');
 if(sub.contract_id){await c.query("INSERT INTO recurring_plan_changes(organisation_id,seller_id,id,contract_id,kind,from_version_id,to_version_id,new_name,new_price_minor,currency,duration_days,effective_from) VALUES($1,$2,$3,$4,'downgrade',$5,$6,$7,$8,$9,$10,$11)",[s.organisationId,s.sellerId,randomUUID(),sub.contract_id,sub.version_id,target,next.name,next.priceMinor,next.currency,next.durationDays,sub.period_end]);await c.query('COMMIT');return;}
 await c.query("INSERT INTO scheduled_plan_changes(organisation_id,seller_id,subscription_id,target_version_id,state) VALUES($1,$2,$3,$4,'scheduled') ON CONFLICT(organisation_id,seller_id,subscription_id) DO UPDATE SET target_version_id=excluded.target_version_id,state='scheduled',scheduled_at=now()",[s.organisationId,s.sellerId,id,target]);
 await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function cancelScheduledDowngrade(s:Scope,id:string){const c=await pool.connect();try{await c.query('BEGIN');if(!(await owned(c,s,id,true)).length)throw Error('change_ineligible');await pending(c,s,id);const sub=(await owned(c,s,id,true))[0]!;if(sub.contract_id){const rc=await c.query("UPDATE recurring_plan_changes SET state=CASE state WHEN 'pending' THEN 'cancelled' ELSE 'revert_pending' END,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND contract_id=$3 AND kind='downgrade' AND state IN ('pending','applied')",[s.organisationId,s.sellerId,sub.contract_id]);if(!rc.rowCount)throw Error('no_scheduled_change');await c.query('COMMIT');return;}const r=await c.query("UPDATE scheduled_plan_changes SET state='cancelled' WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state='scheduled'",[s.organisationId,s.sellerId,id]);if(!r.rowCount)throw Error('no_scheduled_change');await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
// Returns either a checkout to pay for the prorated difference, or {applied:true} when the change was applied without a charge.
export async function changePlan(s:Scope,id:string,target:string){
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');const sub=(await owned(c,s,id,true))[0];if(!sub)throw Error('change_ineligible');await pending(c,s,id);await recurringOpen(c,s,sub.contract_id);
 const next=(await choices(c,s,sub)).find(p=>p.id===target);if(!next)throw Error('change_ineligible');
 const scheduled=(await c.query("SELECT target_version_id FROM scheduled_plan_changes WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state='scheduled'",[s.organisationId,s.sellerId,id])).rows[0];
 const now=Date.now(),end=new Date(sub.period_end).getTime();let amount=next.priceMinor,kind='downgrade_renewal';let paidSegments:any[]=[];
 if(now<end){
 if(scheduled||next.timing!=='immediate_after_settlement'||sub.state!=='paid'||end-now<3600000)throw Error('change_ineligible');
 const segments=(await c.query('SELECT i.*,coalesce(r.refunded_minor,0) AS refunded_minor FROM paid_value_intervals i LEFT JOIN payment_refund_totals r ON (r.organisation_id,r.seller_id,r.payment_id)=(i.organisation_id,i.seller_id,i.payment_id) WHERE i.organisation_id=$1 AND i.seller_id=$2 AND i.subscription_id=$3 AND i.ends_at>now() ORDER BY i.starts_at',[s.organisationId,s.sellerId,id])).rows;
 // Require contiguous coverage from now to the promised expiry; additive
 // payments (previous upgrades) are included in actual remaining cash value.
 if(!segments.length||segments.length>100||segments.some(x=>BigInt(x.refunded_minor)>0n))throw Error('change_requires_review');
 let covered=now;for(const seg of segments){const start=new Date(seg.starts_at).getTime(),stop=new Date(seg.ends_at).getTime();if(start>covered)throw Error('change_requires_review');covered=Math.max(covered,stop);}
 if(covered!==end)throw Error('change_requires_review');paidSegments=segments;
 const quote=multiPeriodUpgradeQuote(segments.map(seg=>({startMs:BigInt(new Date(seg.starts_at).getTime()),endMs:BigInt(new Date(seg.ends_at).getTime()),paidMinor:BigInt(seg.paid_minor),refundedMinor:0n,currency:seg.currency})),BigInt(next.priceMinor),BigInt(next.durationDays)*86400000n,next.currency,BigInt(now),BigInt(end));
 if(quote.additionalMinor>BigInt(Number.MAX_SAFE_INTEGER))throw Error('change_requires_review');
 if(sub.value_carved_until&&new Date(sub.value_carved_until).getTime()>=end)throw Error('change_ineligible');
 if(quote.additionalMinor<BigInt(minChargeMinor(next.currency))){
  // Difference below the processor minimum (or zero) and no unused value: apply the upgrade without a charge and record the waived amount.
  // Direct sellers only: reseller upgrades also consume wholesale credits and keep the reviewed path.
  const direct=await c.query("SELECT 1 FROM sellers WHERE organisation_id=$1 AND id=$2 AND kind='admin'",[s.organisationId,s.sellerId]);if(!direct.rowCount)throw Error('change_requires_review');
  await requireCapacity(c,s.organisationId,sub.server_id,s.sellerId,sub.customer_id);
  const scope=[s.organisationId,s.sellerId,id];
  // Unused prepaid value (the new plan costs less for the remaining time than was paid) is kept as customer credit, never destroyed.
  await c.query('UPDATE commercial_subscriptions SET version_id=$4,price_minor=$5,value_carved_until=CASE WHEN $6::boolean THEN period_end ELSE value_carved_until END WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope,target,next.priceMinor,quote.unusedMinor>0n]);
  await issueCredit(c,{org:s.organisationId,seller:s.sellerId,customer:sub.customer_id,currency:next.currency,amountMinor:quote.unusedMinor,reason:'Unused value from plan change',subscription:id});
  await c.query("INSERT INTO subscription_plan_history(organisation_id,seller_id,id,subscription_id,old_version_id,new_version_id,payment_id,change_kind,waived_minor) VALUES($1,$2,$3,$4,$5,$6,NULL,'upgrade_zero_charge',$7)",[s.organisationId,s.sellerId,randomUUID(),id,sub.version_id,target,quote.additionalMinor.toString()]);
  if(sub.contract_id)await c.query("INSERT INTO recurring_plan_changes(organisation_id,seller_id,id,contract_id,kind,from_version_id,to_version_id,new_name,new_price_minor,currency,duration_days,effective_from) VALUES($1,$2,$3,$4,'upgrade',$5,$6,$7,$8,$9,$10,$11)",[s.organisationId,s.sellerId,randomUUID(),sub.contract_id,sub.version_id,target,next.name,next.priceMinor,next.currency,next.durationDays,sub.period_end]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'subscription.upgrade_zero_charge',$4)",[s.organisationId,randomUUID(),s.userId,JSON.stringify({subscriptionId:id,from:sub.version_id,to:target,waivedMinor:quote.additionalMinor.toString(),creditedMinor:quote.unusedMinor.toString()})]);
  await c.query('COMMIT');return {applied:true as const,name:next.name,waivedMinor:Number(quote.additionalMinor),creditedMinor:Number(quote.unusedMinor)};
 }
 amount=Number(quote.additionalMinor);kind='upgrade';
 }else if(!scheduled||scheduled.target_version_id!==target||next.timing!=='renewal')throw Error('change_ineligible');
 await requireCapacity(c,s.organisationId,sub.server_id,s.sellerId,sub.customer_id);
 const merchant=await c.query("SELECT id,external_account_id FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND provider='stripe' AND test_mode AND status='verified'",[s.organisationId,s.sellerId]);if(merchant.rowCount!==1)throw Error('merchant_not_configured');
 const checkout=randomUUID();const snapshot={oldVersion:sub.version_id,periodEnd:new Date(end).toISOString(),fullPriceMinor:next.priceMinor,quotedAt:new Date(now).toISOString()};
 const inserted=await c.query("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,expires_at,change_subscription_id,change_kind,change_snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,now()+interval '30 minutes',$13,$14,$15) ON CONFLICT DO NOTHING RETURNING id",[s.organisationId,s.sellerId,checkout,sub.customer_id,merchant.rows[0].id,target,sub.server_id,sub.provider,next.name+' — '+kind,amount,next.currency,next.durationDays,id,kind,JSON.stringify(snapshot)]);
 if(!inserted.rowCount)throw Error('checkout_already_pending');if(kind==='upgrade')await reserveProportionalUpgrade(c,s,checkout,sub,next,paidSegments,now);else await reserveCheckoutFunding(c,s,checkout,sub.customer_id,target,sub.server_id);await c.query('COMMIT');return {applied:false as const,id:checkout,name:next.name,amountMinor:amount,currency:next.currency};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Paid-checkout variant: refuses (without changing anything) when the change was applied free of charge instead.
export async function preparePlanChange(s:Scope,id:string,target:string){const r=await changePlan(s,id,target);if(r.applied)throw Error('change_applied_without_charge');return r;}
// Called only within the signed payment settlement transaction. The price,
// source contract and expiry are frozen at checkout creation.
export async function applyPaidPlanChange(c:PoolClient,q:any,payment:string){
 const scope=[q.organisation_id,q.seller_id,q.change_subscription_id],snap=q.change_snapshot;
 const r=await c.query('SELECT * FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',scope);const sub=r.rows[0];
 if(!sub||sub.version_id!==snap.oldVersion||sub.customer_id!==q.customer_id||sub.server_id!==q.server_id||sub.currency!==q.currency||new Date(sub.period_end).toISOString()!==snap.periodEnd||!['paid','expired'].includes(sub.state))throw Error('change_requires_review');
 if(q.change_kind==='upgrade'){
 const refunds=await c.query("SELECT 1 FROM paid_value_intervals i JOIN payment_refund_totals r ON (r.organisation_id,r.seller_id,r.payment_id)=(i.organisation_id,i.seller_id,i.payment_id) WHERE i.organisation_id=$1 AND i.seller_id=$2 AND i.subscription_id=$3 AND i.ends_at>now() AND r.refunded_minor>0",scope);if(refunds.rowCount)throw Error('change_requires_review');
 if(sub.state!=='paid'||new Date(sub.period_end).getTime()<=Date.now())throw Error('change_requires_review');
 await c.query('UPDATE commercial_subscriptions SET version_id=$4,price_minor=$5 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope,q.version_id,snap.fullPriceMinor]);
 await c.query('INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,$9,$6,$7,$8)',[scope[0],scope[1],randomUUID(),scope[2],payment,sub.period_end,q.price_minor,q.currency,snap.quotedAt]);
 // Recurring subscriptions: the new plan price applies to future invoices from the next period; queued for the provider (never retroactive).
 const rc=await c.query("SELECT id FROM recurring_contracts WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND status='active' AND NOT cancel_at_end FOR UPDATE",scope);
 if(rc.rowCount){const target=(await c.query('SELECT name,currency,duration_days FROM plan_versions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[scope[0],scope[1],q.version_id])).rows[0];
  await c.query("INSERT INTO recurring_plan_changes(organisation_id,seller_id,id,contract_id,kind,from_version_id,to_version_id,new_name,new_price_minor,currency,duration_days,effective_from) VALUES($1,$2,$3,$4,'upgrade',$5,$6,$7,$8,$9,$10,$11)",[scope[0],scope[1],randomUUID(),rc.rows[0].id,sub.version_id,q.version_id,target.name,snap.fullPriceMinor,target.currency,target.duration_days,sub.period_end]);}
 }else{
 const change=await c.query("UPDATE scheduled_plan_changes SET state='applied' WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND target_version_id=$4 AND state='scheduled' RETURNING subscription_id",[...scope,q.version_id]);if(!change.rowCount||new Date(sub.period_end).getTime()>Date.now())throw Error('change_requires_review');
 const updated=await c.query("UPDATE commercial_subscriptions SET version_id=$4,price_minor=$5,state='paid',period_start=now(),period_end=now()+($6::integer*interval '1 day') WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 RETURNING period_start,period_end",[...scope,q.version_id,q.price_minor,q.duration_days]);
 await c.query('INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[scope[0],scope[1],randomUUID(),scope[2],payment,updated.rows[0].period_start,updated.rows[0].period_end,q.price_minor,q.currency]);
 }
 await c.query('INSERT INTO subscription_plan_history(organisation_id,seller_id,id,subscription_id,old_version_id,new_version_id,payment_id,change_kind) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[scope[0],scope[1],randomUUID(),scope[2],sub.version_id,q.version_id,payment,q.change_kind]);
}
