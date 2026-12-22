import {randomUUID,randomBytes} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './connection.ts';
import {requireAdmin,subscription,entitlements,targetPolicy,resellerAllows} from './operations.ts';
import {requireCapacity} from './capacity.ts';
import {baseUrl,decryptCredential,encryptCredential} from '../domain/media-discovery.ts';
import {createRestrictedSiloIdentity,createRestrictedJellyfinIdentity,applyJellyfinLibraryPolicy,enforceJellyfinStreams,applyVerifiedPolicy} from '../domain/provider-policy.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const scope=(m:any)=>[m.organisation_id,m.seller_id,m.subscription_id];
const context=(m:any)=>'sandbox-password:'+scope(m).join(':');
const key=()=>process.env.MEDIA_ENCRYPTION_KEY??'';
const allowed=()=> (process.env.MEDIA_SANDBOX_ORIGINS??'').split(',').map(x=>x.trim()).filter(x=>(process.env.MEDIA_ALLOWED_ORIGINS??'').split(',').map(y=>y.trim()).includes(x));
const active="state NOT IN ('completed','rolled_back','recovered')";
function cfg(m:any,s:any){if(process.env.ENABLE_PROVIDER_SANDBOX!=='true'||!['silo','jellyfin'].includes(s.provider)||!s.sandbox_only||!s.base_url||!s.encrypted_api_key||!s.customer_url)throw Error('migration_not_certified');baseUrl(s.base_url,allowed());return {provider:s.provider as 'silo'|'jellyfin',url:s.base_url as string,apiKey:decryptCredential(s.encrypted_api_key,key(),m.organisation_id+':'+s.id),allowedOrigins:allowed(),expectedUsername:'plixfen_'+m.subscription_id.replaceAll('-','')};}
async function validate(c:PoolClient,m:any){
 const s=await subscription(c,...scope(m) as [string,string,string]);
 if(s.server_id!==m.source_id||s.billing!=='one_time'||s.state!=='paid'||new Date(s.period_end).getTime()<=Date.now()||!s.eligible_servers.includes(m.destination_id))throw Error('migration_contract_changed');
 if((await c.query("SELECT 1 FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND state='pending' AND (extension_of=$3 OR change_subscription_id=$3)",scope(m))).rowCount)throw Error('migration_payment_pending');
 if((await c.query("SELECT 1 FROM scheduled_plan_changes WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state='scheduled'",scope(m))).rowCount)throw Error('migration_payment_pending');
 const servers=(await c.query('SELECT * FROM media_servers WHERE organisation_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[m.organisation_id,[m.source_id,m.destination_id]])).rows;
 const src=servers.find(x=>x.id===m.source_id),dst=servers.find(x=>x.id===m.destination_id);
 if(!src||!dst||!dst.available||!dst.stream_limit_verified||!dst.last_discovery_at||Date.now()-new Date(dst.last_discovery_at).getTime()>=86400000)throw Error('migration_not_certified');
 const from=cfg(m,src),to=cfg(m,dst);
 if(from.provider!==to.provider||baseUrl(from.url,allowed())===baseUrl(to.url,allowed()))throw Error('migration_same_endpoint');
 const policy=await entitlements(c,s,Date.now()),mapped=await targetPolicy(c,m.organisation_id,m.destination_id,policy.libraryGroups);
 if(mapped.missing.length||!await resellerAllows(c,s,m.destination_id,policy.streams,policy.libraryGroups))throw Error('migration_policy_changed');
 await requireCapacity(c,m.organisation_id,m.destination_id,m.seller_id,s.customer_id);
 const a=(await c.query('SELECT * FROM sandbox_assignments WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 FOR UPDATE',scope(m))).rows[0];
 if(!a||a.server_id!==m.source_id||!a.external_user_id||a.external_user_id!==m.source_external_id||!['verified','suspended'].includes(a.state))throw Error('migration_assignment_changed');
 return {s,from,to};
}
async function summary(c:PoolClient,m:any){await c.query("UPDATE migration_batches b SET state=CASE WHEN EXISTS(SELECT 1 FROM migration_executions e WHERE (e.organisation_id,e.batch_seller_id,e.batch_id)=(b.organisation_id,b.seller_id,b.id) AND e.state IN ('queued','creating','staged')) THEN 'running' WHEN EXISTS(SELECT 1 FROM migration_executions e WHERE (e.organisation_id,e.batch_seller_id,e.batch_id)=(b.organisation_id,b.seller_id,b.id) AND e.state='needs_review') THEN 'failed' ELSE 'completed' END WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[m.organisation_id,m.batch_seller_id,m.batch_id]);}
export async function approveMigration(a:Actor,batch:string){
 const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,a);
 const b=(await c.query("SELECT * FROM migration_batches WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='draft' AND provider IN ('silo','jellyfin') FOR UPDATE",[a.organisationId,a.sellerId,batch])).rows[0];if(!b)throw Error('invalid_migration');
 const targets=(await c.query("SELECT t.subscription_seller_id AS seller_id,t.subscription_id,s.customer_id,a.external_user_id FROM migration_preview_targets t JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.id)=(t.organisation_id,t.subscription_seller_id,t.subscription_id) JOIN sandbox_assignments a ON (a.organisation_id,a.seller_id,a.subscription_id)=(s.organisation_id,s.seller_id,s.id) WHERE t.organisation_id=$1 AND t.batch_seller_id=$2 AND t.batch_id=$3 AND t.state='eligible' ORDER BY t.subscription_id FOR UPDATE OF s",[a.organisationId,a.sellerId,batch])).rows;
 if(!targets.length)throw Error('migration_no_assignments');
 let count=0;for(const t of targets){const m={...t,organisation_id:a.organisationId,batch_seller_id:a.sellerId,batch_id:batch,source_id:b.source_id,destination_id:b.destination_id,source_external_id:t.external_user_id};await c.query('SAVEPOINT candidate');try{
 await validate(c,m);await c.query("INSERT INTO migration_executions(id,organisation_id,batch_seller_id,batch_id,seller_id,subscription_id,customer_id,source_id,destination_id,source_external_id,password_box,state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'queued')",[randomUUID(),m.organisation_id,m.batch_seller_id,m.batch_id,m.seller_id,m.subscription_id,m.customer_id,m.source_id,m.destination_id,m.source_external_id,encryptCredential(randomBytes(24).toString('base64url'),key(),context(m))]);count++;await c.query('RELEASE SAVEPOINT candidate');
 }catch{await c.query('ROLLBACK TO SAVEPOINT candidate');await c.query('RELEASE SAVEPOINT candidate');await c.query("UPDATE migration_preview_targets SET state='blocked',reason='execution_preflight_failed' WHERE organisation_id=$1 AND batch_seller_id=$2 AND batch_id=$3 AND subscription_seller_id=$4 AND subscription_id=$5",[m.organisation_id,m.batch_seller_id,m.batch_id,m.seller_id,m.subscription_id]);}}
 if(!count)throw Error('migration_no_assignments');
 await c.query("UPDATE migration_batches SET state='approved' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[a.organisationId,a.sellerId,batch]);await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'migration.approved',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({batchId:batch,count})]);await c.query('COMMIT');return count;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function processSandboxMigration(fetcher:typeof fetch=fetch){
 if(process.env.ENABLE_PROVIDER_SANDBOX!=='true')return null;
 const m=(await pool.query("SELECT * FROM migration_executions WHERE state IN ('queued','creating','staged') ORDER BY created_at,id LIMIT 1")).rows[0];if(!m)return null;
 const c=await pool.connect(),lock='sandbox-delivery:'+scope(m).join(':');let locked=false;try{
 locked=(await c.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok',[lock])).rows[0].ok;if(!locked)return null;
 let current=(await c.query('SELECT * FROM migration_executions WHERE id=$1',[m.id])).rows[0];if(!['queued','creating','staged'].includes(current.state))return null;
 if(current.state==='creating')throw Error('ambiguous_destination_creation');
 if(current.state==='queued'){
 await c.query('BEGIN');await c.query('SELECT id FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',scope(m));const {s,to}=await validate(c,current);
 const email=(await c.query('SELECT email FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[m.organisation_id,m.seller_id,s.customer_id])).rows[0]?.email;
 if(!email)throw Error('migration_customer_missing');
 await c.query("UPDATE migration_executions SET state='creating',updated_at=now() WHERE id=$1",[m.id]);await c.query('COMMIT');
 const input={username:to.expectedUsername,email,password:decryptCredential(current.password_box,key(),context(m))};const external=to.provider==='jellyfin'?await createRestrictedJellyfinIdentity(to,input,fetcher):await createRestrictedSiloIdentity(to,input,fetcher);
 await c.query("UPDATE migration_executions SET destination_external_id=$2,state='staged',updated_at=now() WHERE id=$1",[m.id,external]);current={...current,destination_external_id:external,state:'staged'};
 }
 // Stage and verify destination disabled before touching the original account.
 // The only enable operation happens in normal reconciliation AFTER atomic cutover.
 await c.query('BEGIN');await c.query('SELECT id FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',scope(m));const {from,to}=await validate(c,current);
 const disabled={enabled:false,streams:1,libraryIds:[]};
 await verifyDisabled(to,current.destination_external_id,fetcher);
 await verifyDisabled(from,current.source_external_id,fetcher);
 await c.query('UPDATE commercial_subscriptions SET server_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope(m),m.destination_id]);
 await c.query("UPDATE sandbox_assignments SET server_id=$4,external_user_id=$5,password_box=$6,state='staged',observed_policy=NULL,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",[...scope(m),m.destination_id,current.destination_external_id,current.password_box]);
 await c.query("UPDATE desired_access SET delivery_state='pending',updated_at=now()-interval '2 minutes' WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",scope(m));
 await c.query("UPDATE migration_executions SET state='completed',password_box=NULL,updated_at=now() WHERE id=$1",[m.id]);await summary(c,m);await c.query("INSERT INTO audit_events(organisation_id,id,action,metadata) VALUES($1,$2,'migration.cutover',$3)",[m.organisation_id,randomUUID(),JSON.stringify({batchId:m.batch_id,subscriptionId:m.subscription_id,source:m.source_id,destination:m.destination_id})]);await c.query('COMMIT');return 'completed';
 }catch{await c.query('ROLLBACK').catch(()=>{});await c.query("UPDATE migration_executions SET state='needs_review',error_code=CASE WHEN state='queued' THEN 'not_started' WHEN destination_external_id IS NULL THEN 'creation_unconfirmed' ELSE 'execution_requires_review' END,updated_at=now() WHERE id=$1 AND state NOT IN ('completed','rolled_back','recovered')",[m.id]);await summary(c,m);return 'needs_review';}
 finally{if(locked)await c.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[lock]).catch(()=>{});c.release();}
}
// Until a move is closed the customer's delivery is paused and they cannot extend, so every stopped move needs a way out. `checked` is the administrator saying
// they looked at the destination server: needed only when we asked it to create an account and never heard back.
export async function rollbackSandboxMigration(a:Actor,id:string,fetcher:typeof fetch=fetch,checked=false){
 const c=await pool.connect();let lock:string|undefined;try{await c.query('BEGIN');await requireAdmin(c,a);
 const m=(await c.query("SELECT * FROM migration_executions WHERE organisation_id=$1 AND batch_seller_id=$2 AND id=$3 AND state IN ('queued','staged','needs_review')",[a.organisationId,a.sellerId,id])).rows[0];if(!m)throw Error('invalid_migration');
 lock='sandbox-delivery:'+scope(m).join(':');if(!(await c.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok',[lock])).rows[0].ok){lock=undefined;throw Error('migration_busy');}
 const current=(await c.query('SELECT * FROM migration_executions WHERE id=$1 FOR UPDATE',[id])).rows[0];if(!['queued','staged','needs_review'].includes(current.state)||current.state!=='queued'&&current.error_code!=='not_started'&&!checked&&!current.destination_external_id)throw Error('migration_requires_review');
 const s=(await c.query('SELECT server_id FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',scope(m))).rows[0];if(s?.server_id!==m.source_id)throw Error('migration_contract_changed');
 if(current.destination_external_id){const dst=(await c.query('SELECT * FROM media_servers WHERE organisation_id=$1 AND id=$2 FOR UPDATE',[m.organisation_id,m.destination_id])).rows[0];await verifyDisabled(cfg(m,dst),current.destination_external_id,fetcher);}
 await c.query("UPDATE migration_executions SET state='rolled_back',password_box=NULL,updated_at=now() WHERE id=$1",[id]);await c.query("UPDATE desired_access SET delivery_state='pending',updated_at=now()-interval '2 minutes' WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",scope(m));await summary(c,m);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'migration.rollback',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({executionId:id,...(checked&&!current.destination_external_id?{checkedByHand:true}:{})})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{if(lock)await c.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[lock]).catch(()=>{});c.release();}
}

// Post-cutover recovery: moves a customer back to the ORIGINAL source server after a completed migration. The original source
// account was only suspended (never deleted), so it is reused. Both accounts are driven to a verified disabled state before the
// assignment is switched, so the customer is never enabled on two servers at once; normal reconciliation then enables the source.
// The customer keeps their original source credentials (PlixFen never held them); playback history is not migrated either way.
export async function recoverSandboxMigration(a:Actor,id:string,fetcher:typeof fetch=fetch){
 const c=await pool.connect();let lock:string|undefined;try{await c.query('BEGIN');await requireAdmin(c,a);
 const m=(await c.query("SELECT * FROM migration_executions WHERE organisation_id=$1 AND batch_seller_id=$2 AND id=$3 AND state='completed' FOR UPDATE",[a.organisationId,a.sellerId,id])).rows[0];if(!m||!m.destination_external_id||!m.source_external_id)throw Error('invalid_migration');
 lock='sandbox-delivery:'+scope(m).join(':');if(!(await c.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS ok',[lock])).rows[0].ok){lock=undefined;throw Error('migration_busy');}
 await c.query('SELECT id FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',scope(m));
 const sub=await subscription(c,...scope(m) as [string,string,string]);
 if(sub.server_id!==m.destination_id||!['paid','trial','expired'].includes(sub.state))throw Error('migration_contract_changed');
 if((await c.query("SELECT 1 FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND state='pending' AND (extension_of=$3 OR change_subscription_id=$3)",scope(m))).rowCount)throw Error('migration_payment_pending');
 if((await c.query("SELECT 1 FROM migration_executions WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state NOT IN ('completed','rolled_back','recovered')",scope(m))).rowCount)throw Error('migration_busy');
 const asg=(await c.query('SELECT * FROM sandbox_assignments WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 FOR UPDATE',scope(m))).rows[0];
 if(!asg||asg.server_id!==m.destination_id||asg.external_user_id!==m.destination_external_id||!['verified','suspended','staged'].includes(asg.state))throw Error('migration_assignment_changed');
 const servers=(await c.query('SELECT * FROM media_servers WHERE organisation_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',[m.organisation_id,[m.source_id,m.destination_id]])).rows;
 const src=servers.find(x=>x.id===m.source_id),dst=servers.find(x=>x.id===m.destination_id);
 if(!src||!dst||!src.available||!src.last_discovery_at||Date.now()-new Date(src.last_discovery_at).getTime()>=86400000)throw Error('migration_not_certified');
 const from=cfg(m,dst),to=cfg(m,src);if(from.provider!==to.provider||baseUrl(from.url,allowed())===baseUrl(to.url,allowed()))throw Error('migration_same_endpoint');
 const policy=await entitlements(c,sub,Date.now()),mapped=await targetPolicy(c,m.organisation_id,m.source_id,policy.libraryGroups);
 if(mapped.missing.length||!await resellerAllows(c,sub,m.source_id,policy.streams,policy.libraryGroups))throw Error('migration_policy_changed');
 await requireCapacity(c,m.organisation_id,m.source_id,m.seller_id,sub.customer_id);
 // Provider side effects first (idempotent): any failure aborts before a single database change.
 await verifyDisabled(from,m.destination_external_id,fetcher);
 await verifyDisabled(to,m.source_external_id,fetcher);
 await c.query('UPDATE commercial_subscriptions SET server_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[...scope(m),m.source_id]);
 await c.query("UPDATE sandbox_assignments SET server_id=$4,external_user_id=$5,password_box=NULL,state='staged',observed_policy=NULL,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",[...scope(m),m.source_id,m.source_external_id]);
 await c.query("UPDATE desired_access SET delivery_state='pending',updated_at=now()-interval '2 minutes' WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",scope(m));
 await c.query("UPDATE migration_executions SET state='recovered',updated_at=now() WHERE id=$1",[m.id]);await summary(c,m);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'migration.recovered',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({executionId:id,subscriptionId:m.subscription_id,from:m.destination_id,to:m.source_id})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{if(lock)await c.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[lock]).catch(()=>{});c.release();}
}

async function verifyDisabled(config:ReturnType<typeof cfg>,id:string,fetcher:typeof fetch){const disabled={enabled:false,streams:1,libraryIds:[]};if(config.provider==='jellyfin'){await applyJellyfinLibraryPolicy(config,id,disabled,fetcher);await enforceJellyfinStreams(config,id,0,fetcher);}else await applyVerifiedPolicy(config,id,disabled,fetcher);}
