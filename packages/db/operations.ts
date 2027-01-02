import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './connection.ts';
import {effectiveEntitlements,type Override} from '../domain/entitlements.ts';
import type {PlanVersion} from '../domain/catalogue.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export async function requireAdmin(c:PoolClient,a:Actor){const r=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[a.organisationId,a.sellerId,a.userId]);if(!r.rowCount)throw Error('forbidden_resources');}
export async function subscription(c:PoolClient,org:string,seller:string,id:string){
 const r=await c.query(`SELECT s.*,v.name,v.streams,v.duration_days,v.billing,ARRAY(SELECT group_id FROM plan_libraries l WHERE (l.organisation_id,l.seller_id,l.version_id)=(s.organisation_id,s.seller_id,s.version_id)) AS groups,ARRAY(SELECT server_id FROM plan_servers p WHERE (p.organisation_id,p.seller_id,p.version_id)=(s.organisation_id,s.seller_id,s.version_id)) AS eligible_servers FROM commercial_subscriptions s JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(s.organisation_id,s.seller_id,s.version_id) WHERE s.organisation_id=$1 AND s.seller_id=$2 AND s.id=$3`,[org,seller,id]);if(!r.rowCount)throw Error('subscription_not_found');return r.rows[0];
}
export async function entitlements(c:PoolClient,s:any,at:number){
 const p:PlanVersion={id:s.version_id,organisationId:s.organisation_id,sellerId:s.seller_id,name:s.name,provider:s.provider,priceMinor:Number(s.price_minor),currency:s.currency,durationDays:s.duration_days,billing:s.billing,streams:s.streams,libraryGroups:s.groups,serverIds:s.eligible_servers,published:true};
 const r=await c.query('SELECT id,starts_at,ends_at,streams,library_groups FROM customer_overrides WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3',[s.organisation_id,s.seller_id,s.id]);
 const overrides:Override[]=r.rows.map(o=>({id:o.id,startsAt:new Date(o.starts_at).getTime(),endsAt:o.ends_at?new Date(o.ends_at).getTime():null,streams:o.streams??undefined,libraryGroups:o.library_groups??undefined}));
 return effectiveEntitlements(p,overrides,at);
}
export async function targetPolicy(c:PoolClient,org:string,server:string,groups:readonly string[]){
 const r=await c.query('SELECT m.group_id,m.external_library_id FROM library_mappings m JOIN discovered_libraries d ON (d.organisation_id,d.server_id,d.external_id)=(m.organisation_id,m.server_id,m.external_library_id) WHERE m.organisation_id=$1 AND m.server_id=$2 AND d.present',[org,server]);const mappings=new Map(r.rows.map(x=>[x.group_id,x.external_library_id]));
 const missing=groups.filter(x=>!mappings.has(x));return {missing,libraryIds:groups.filter(x=>mappings.has(x)).map(x=>mappings.get(x) as string)};
}
export async function resellerAllows(c:PoolClient,s:any,server:string,streams:number,groups:readonly string[]){
 const seller=await c.query('SELECT kind FROM sellers WHERE organisation_id=$1 AND id=$2',[s.organisation_id,s.seller_id]);if(seller.rows[0]?.kind!=='reseller')return true;
 const grants=await c.query('SELECT max_streams FROM reseller_server_grants WHERE organisation_id=$1 AND seller_id=$2 AND server_id=$3',[s.organisation_id,s.seller_id,server]);
 const libs=await c.query('SELECT group_id FROM reseller_library_grants WHERE organisation_id=$1 AND seller_id=$2',[s.organisation_id,s.seller_id]);
 return Boolean(grants.rowCount&&grants.rows[0].max_streams>=streams&&groups.every(g=>libs.rows.some(x=>x.group_id===g)));
}
export async function saveOverride(actor:Actor,id:string,streams:number|null,groups:readonly string[]|null,hours:number,reason:string){
 if((streams===null&&groups===null)||!Number.isSafeInteger(hours)||hours<0||hours>87600||!reason.trim()||(streams!==null&&(!Number.isSafeInteger(streams)||streams<1||streams>1000))||(groups!==null&&new Set(groups).size!==groups.length))throw Error('invalid_override');
 const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,actor);
 const target=await c.query("SELECT seller_id FROM commercial_subscriptions WHERE organisation_id=$1 AND id=$2 AND state='paid' AND period_end>now() FOR UPDATE",[actor.organisationId,id]);if(target.rowCount!==1)throw Error('subscription_not_found');
 const seller=target.rows[0].seller_id,s=await subscription(c,actor.organisationId,seller,id),now=Date.now(),current=await entitlements(c,s,now);
 const next={streams:streams??current.streams,libraryGroups:groups??current.libraryGroups};const valid=await c.query('SELECT id FROM library_groups WHERE organisation_id=$1',[actor.organisationId]);if(!next.libraryGroups.every(g=>valid.rows.some(x=>x.id===g)))throw Error('invalid_override');
 if(!await resellerAllows(c,s,s.server_id,next.streams,next.libraryGroups))throw Error('forbidden_resources');
 const agreement=await c.query('SELECT mode FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2',[actor.organisationId,seller]);
 if(agreement.rows[0]?.mode==='credits'&&(next.streams>current.streams||next.libraryGroups.some(g=>!current.libraryGroups.includes(g))))throw Error('credit_quote_required');
 const ends=hours===0?null:new Date(now+hours*3600000);
 const conflict=await c.query("SELECT 1 FROM customer_overrides WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND tstzrange(starts_at,ends_at,'[)') && tstzrange($4::timestamptz,$5::timestamptz,'[)') AND (($6::boolean AND streams IS NOT NULL) OR ($7::boolean AND library_groups IS NOT NULL))",[actor.organisationId,seller,id,new Date(now),ends,streams!==null,groups!==null]);if(conflict.rowCount)throw Error('overlapping_overrides');
 const oid=randomUUID();await c.query('INSERT INTO customer_overrides(organisation_id,seller_id,id,subscription_id,starts_at,ends_at,streams,library_groups,actor_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[actor.organisationId,seller,oid,id,new Date(now),ends,streams,groups,actor.userId,reason]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'override.created',$4)",[actor.organisationId,randomUUID(),actor.userId,JSON.stringify({subscriptionId:id,overrideId:oid,reason})]);await c.query('COMMIT');return oid;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function createMigrationPreview(actor:Actor,source:string,destination:string){
 if(source===destination)throw Error('invalid_migration');const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');await requireAdmin(c,actor);
 const servers=await c.query('SELECT * FROM media_servers WHERE organisation_id=$1 AND id=ANY($2::uuid[])',[actor.organisationId,[source,destination]]);
 const src=servers.rows.find(r=>r.id===source),dst=servers.rows.find(r=>r.id===destination);if(!src||!dst||src.provider!==dst.provider)throw Error('incompatible_server');
 const id=randomUUID();await c.query('INSERT INTO migration_batches(organisation_id,seller_id,id,source_id,destination_id,provider,actor_id) VALUES($1,$2,$3,$4,$5,$6,$7)',[actor.organisationId,actor.sellerId,id,source,destination,src.provider,actor.userId]);
 const assigned=await c.query("SELECT DISTINCT seller_id,customer_id FROM commercial_subscriptions WHERE organisation_id=$1 AND server_id=$2 AND state='paid' AND period_end>now()",[actor.organisationId,destination]);const occupied=new Set(assigned.rows.map(r=>r.seller_id+':'+r.customer_id));
 const customers=await c.query("SELECT id,seller_id,customer_id FROM commercial_subscriptions WHERE organisation_id=$1 AND server_id=$2 AND state='paid' AND period_end>now() ORDER BY seller_id,customer_id,id LIMIT 5001",[actor.organisationId,source]);if(customers.rows.length>5000)throw Error('invalid_migration');
 for(const candidate of customers.rows){const s=await subscription(c,actor.organisationId,candidate.seller_id,candidate.id),policy=await entitlements(c,s,Date.now());const mapped=await targetPolicy(c,actor.organisationId,destination,policy.libraryGroups);let reason='compatible';
  if(!dst.available||!dst.stream_limit_verified||!dst.last_discovery_at||Date.now()-new Date(dst.last_discovery_at).getTime()>=86400000)reason='destination_capability_unverified';
  else if(!s.eligible_servers.includes(destination))reason='destination_not_in_contract_eligibility';
  else if(mapped.missing.length)reason='missing_library_mapping';
  else if(!await resellerAllows(c,s,destination,policy.streams,policy.libraryGroups))reason='reseller_resource_not_granted';
  else if(dst.max_active_customers===null)reason='destination_capacity_not_configured';
  else if(!occupied.has(candidate.seller_id+':'+candidate.customer_id)&&occupied.size>=dst.max_active_customers)reason='destination_capacity_exhausted';
  if(reason==='compatible')occupied.add(candidate.seller_id+':'+candidate.customer_id);
  await c.query('INSERT INTO migration_preview_targets VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[actor.organisationId,actor.sellerId,id,candidate.seller_id,candidate.id,reason==='compatible'?'eligible':'blocked',reason,JSON.stringify({...policy,libraryIds:mapped.libraryIds})]);
 }
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'migration.preview_created',$4)",[actor.organisationId,randomUUID(),actor.userId,JSON.stringify({batchId:id,count:customers.rows.length})]);await c.query('COMMIT');return id;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function latestMigrationPreview(org:string,seller:string):Promise<{id:string;state:string;source:string;destination:string;items:{state:string;reason:string;customer:string;plan:string}[]}|null>{
 const batch=await pool.query('SELECT b.id,b.state,s.location AS source,d.location AS destination FROM migration_batches b JOIN media_servers s ON (s.organisation_id,s.id)=(b.organisation_id,b.source_id) JOIN media_servers d ON (d.organisation_id,d.id)=(b.organisation_id,b.destination_id) WHERE b.organisation_id=$1 AND b.seller_id=$2 ORDER BY b.created_at DESC LIMIT 1',[org,seller]);if(!batch.rowCount)return null;const r=batch.rows[0];
 const items=await pool.query('SELECT coalesce(e.state,t.state) AS state,coalesce(e.error_code,t.reason) AS reason,c.display_name AS customer,v.name AS plan FROM migration_preview_targets t JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.id)=(t.organisation_id,t.subscription_seller_id,t.subscription_id) JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(s.organisation_id,s.seller_id,s.customer_id) JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(s.organisation_id,s.seller_id,s.version_id) LEFT JOIN migration_executions e ON (e.organisation_id,e.batch_seller_id,e.batch_id,e.seller_id,e.subscription_id)=(t.organisation_id,t.batch_seller_id,t.batch_id,t.subscription_seller_id,t.subscription_id) WHERE t.organisation_id=$1 AND t.batch_seller_id=$2 AND t.batch_id=$3 ORDER BY t.state,c.display_name LIMIT 5000',[org,seller,r.id]);return {id:String(r.id),state:String(r.state),source:String(r.source),destination:String(r.destination),items:items.rows.map(item=>({state:String(item.state),reason:String(item.reason),customer:String(item.customer),plan:String(item.plan)}))};
}
// Works out a customer's access and stores it. If something else updates the same row meanwhile, PostgreSQL rolls this back whole, so it is safe to work it out again.
export async function resolveDesiredAccess(org:string,seller:string,id:string){
 for(let attempt=1;;attempt++)try{return await resolveDesiredAccessOnce(org,seller,id);}
 catch(e:any){if(e?.code!=='40001'||attempt>=8)throw e;await new Promise(r=>setTimeout(r,Math.random()*20*attempt));}
}
async function resolveDesiredAccessOnce(org:string,seller:string,id:string){
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ');const s=await subscription(c,org,seller,id),at=Date.now(),p=await entitlements(c,s,at);
 const held=await c.query('SELECT 1 FROM subscription_access_holds WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND released_at IS NULL',[org,seller,id]);const agreement=await c.query('SELECT mode,status,paid_through,manual_suspended_at FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2',[org,seller]);
 const a=agreement.rows[0];const estateAllowed=!a||(!a.manual_suspended_at&&a.status==='active'&&(a.mode==='credits'||(a.paid_through&&new Date(a.paid_through).getTime()>at)));
 const trial=s.state==='trial'&&(await c.query('SELECT 1 FROM trial_issuances WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND converted_at IS NULL',[org,seller,id])).rowCount===1;
 const enabled=(s.state==='paid'||trial)&&new Date(s.period_start).getTime()<=at&&new Date(s.period_end).getTime()>at&&!held.rowCount&&Boolean(estateAllowed);
 const mapping=await targetPolicy(c,org,s.server_id,p.libraryGroups);
 const state=mapping.missing.length?'blocked_configuration':'blocked_certification';
 const policy={enabled,streams:p.streams,libraryGroups:p.libraryGroups,libraryIds:mapping.libraryIds,missing:mapping.missing};
 await c.query('INSERT INTO desired_access(organisation_id,seller_id,subscription_id,policy,delivery_state) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organisation_id,seller_id,subscription_id) DO UPDATE SET policy=excluded.policy,delivery_state=excluded.delivery_state,updated_at=now()',[org,seller,id,JSON.stringify(policy),state]);await c.query('COMMIT');return {policy,state};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function operationsSnapshot(org:string){
 const subs=await pool.query("SELECT s.id,c.display_name AS customer,v.name AS plan,m.location FROM commercial_subscriptions s JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(s.organisation_id,s.seller_id,s.customer_id) JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(s.organisation_id,s.seller_id,s.version_id) JOIN media_servers m ON (m.organisation_id,m.id)=(s.organisation_id,s.server_id) WHERE s.organisation_id=$1 AND s.state='paid' AND s.period_end>now() ORDER BY c.display_name LIMIT 1000",[org]);
 const pending=await pool.query("SELECT count(*) FROM desired_access WHERE organisation_id=$1 AND delivery_state NOT IN ('verified','suspended')",[org]);const hb=await pool.query("SELECT last_seen_at FROM worker_heartbeats WHERE worker_name='operations'");const audit=await pool.query('SELECT action,created_at FROM audit_events WHERE organisation_id=$1 ORDER BY created_at DESC LIMIT 20',[org]);
 const failedJobs=(await pool.query("SELECT id,seller_id,attempts,last_error FROM provider_jobs WHERE organisation_id=$1 AND state='failed' AND kind='sandbox_reconcile' ORDER BY available_at DESC LIMIT 100",[org])).rows;const review=await pool.query("SELECT (SELECT count(*) FROM migration_executions WHERE organisation_id=$1 AND state='needs_review') AS migration,(SELECT count(*) FROM desired_access WHERE organisation_id=$1 AND delivery_state='needs_review') AS access",[org]);return {subscriptions:subs.rows,pending:pending.rows[0].count,failedJobs,migrationReview:Number(review.rows[0].migration),accessReview:Number(review.rows[0].access),worker:hb.rowCount&&Date.now()-new Date(hb.rows[0].last_seen_at).getTime()<180000?'Online':'Offline',audit:audit.rows};
}

export async function changeManualHold(actor:Actor,id:string,action:'suspend'|'restore',reason:string){
 if(!['suspend','restore'].includes(action)||!reason.trim()||reason.length>250)throw Error('invalid_hold');
 const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,actor);
 const s=await c.query("SELECT seller_id FROM commercial_subscriptions WHERE organisation_id=$1 AND id=$2 AND state IN ('paid','expired') FOR UPDATE",[actor.organisationId,id]);if(s.rowCount!==1)throw Error('subscription_not_found');
 const scope=[actor.organisationId,s.rows[0].seller_id,id];
 if(action==='suspend')await c.query("INSERT INTO subscription_access_holds(organisation_id,seller_id,subscription_id,source,source_key,reason) VALUES($1,$2,$3,'admin','manual',$4) ON CONFLICT(organisation_id,seller_id,subscription_id,source,source_key) DO UPDATE SET released_at=NULL,reason=excluded.reason,created_at=now()",[...scope,reason]);
 else await c.query("UPDATE subscription_access_holds SET released_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND source='admin' AND source_key='manual' AND released_at IS NULL",scope);
 await c.query("UPDATE desired_access SET delivery_state='pending',updated_at=now()-interval '2 minutes' WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",scope);
 await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[scope[0],scope[1],randomUUID(),'admin-hold:'+randomUUID(),JSON.stringify({subscriptionId:id})]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,$4,$5)",[actor.organisationId,randomUUID(),actor.userId,'subscription.manual_'+action,JSON.stringify({subscriptionId:id,reason})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function changeResellerSuspension(actor:Actor,seller:string,action:'suspend'|'restore',reason:string){
 if(!['suspend','restore'].includes(action)||!reason.trim()||reason.length>250)throw Error('invalid_hold');
 const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,actor);
 const r=await c.query("UPDATE reseller_agreements SET manual_suspended_at=CASE WHEN $3='suspend' THEN now() ELSE NULL END,manual_suspension_reason=CASE WHEN $3='suspend' THEN $4 ELSE NULL END WHERE organisation_id=$1 AND seller_id=$2 RETURNING seller_id",[actor.organisationId,seller,action,reason]);if(!r.rowCount)throw Error('forbidden_resources');
 await c.query("UPDATE desired_access SET delivery_state='pending',updated_at=now()-interval '2 minutes' WHERE organisation_id=$1 AND seller_id=$2",[actor.organisationId,seller]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,$4,$5)",[actor.organisationId,randomUUID(),actor.userId,'reseller.manual_'+action,JSON.stringify({sellerId:seller,reason})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

export async function requeueFailedReconcile(actor:Actor,seller:string,id:string){const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,actor);const r=await c.query("UPDATE provider_jobs j SET state='queued',attempts=0,available_at=now(),lease_token=NULL,lease_until=NULL,last_error=NULL WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND kind='sandbox_reconcile' AND state='failed' AND EXISTS(SELECT 1 FROM commercial_subscriptions s WHERE (s.organisation_id,s.seller_id)=(j.organisation_id,j.seller_id) AND s.id::text=j.payload->>'subscriptionId') RETURNING id",[actor.organisationId,seller,id]);if(!r.rowCount)throw Error('invalid_form');await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'provider.job_requeued',$4)",[actor.organisationId,randomUUID(),actor.userId,JSON.stringify({jobId:id,sellerId:seller})]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
