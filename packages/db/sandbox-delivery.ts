import {randomBytes,randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {requireAdmin,resolveDesiredAccess} from './operations.ts';
import {baseUrl,decryptCredential,encryptCredential} from '../domain/media-discovery.ts';
import {createRestrictedSiloIdentity,createRestrictedJellyfinIdentity,applyJellyfinLibraryPolicy,enforceJellyfinStreams,applyVerifiedPolicy,verifyStagedEmbyAccount} from '../domain/provider-policy.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
const context=(org:string,seller:string,id:string)=>'sandbox-password:'+org+':'+seller+':'+id;
const key=()=>process.env.MEDIA_ENCRYPTION_KEY??'';
const origins=(name:string)=>(process.env[name]??'').split(',').map(x=>x.trim()).filter(Boolean);
async function state(org:string,seller:string,id:string,value:string){await pool.query('UPDATE desired_access SET delivery_state=$4,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3',[org,seller,id,value]);return {state:value};}
export async function reconcileSandboxSilo(org:string,seller:string,id:string,fetcher:typeof fetch=fetch){
 const lock=await pool.connect();const lockKey='sandbox-delivery:'+org+':'+seller+':'+id;let locked=false;
 try{
 const l=await lock.query('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired',[lockKey]);locked=Boolean(l.rows[0].acquired);if(!locked)return {state:'pending'};
 if((await pool.query("SELECT 1 FROM migration_executions WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state NOT IN ('completed','rolled_back','recovered')",[org,seller,id])).rowCount)return {state:'pending'};
 const desired=await resolveDesiredAccess(org,seller,id);
 // Only opt-in test servers, for settled sandbox payments, trials and access an administrator gave by hand (including imports and cash payments). No real access can
 // result from a Stripe test payment on a normal commercial server.
 if(process.env.ENABLE_PROVIDER_SANDBOX!=='true')return {state:desired.state};
 const r=await pool.query(`SELECT s.server_id,c.email,m.base_url,m.encrypted_api_key,m.available,m.stream_limit_verified,m.last_discovery_at,m.customer_url,m.sandbox_only,m.provider
 FROM commercial_subscriptions s JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(s.organisation_id,s.seller_id,s.customer_id)
 JOIN media_servers m ON (m.organisation_id,m.id)=(s.organisation_id,s.server_id)
 WHERE s.organisation_id=$1 AND s.seller_id=$2 AND s.id=$3 AND (EXISTS(SELECT 1 FROM checkout_intents q JOIN merchant_accounts a ON (a.organisation_id,a.seller_id,a.id)=(q.organisation_id,q.seller_id,q.merchant_id) WHERE (q.organisation_id,q.seller_id,q.subscription_id)=(s.organisation_id,s.seller_id,s.id) AND q.state='settled' AND a.test_mode) OR EXISTS(SELECT 1 FROM trial_issuances t WHERE (t.organisation_id,t.seller_id,t.subscription_id)=(s.organisation_id,s.seller_id,s.id)) OR EXISTS(SELECT 1 FROM manual_grants g WHERE (g.organisation_id,g.seller_id,g.subscription_id)=(s.organisation_id,s.seller_id,s.id)))`,[org,seller,id]);
 if(r.rowCount!==1)return {state:desired.state};const target=r.rows[0];
 if(!target.sandbox_only||!['silo','jellyfin','emby'].includes(target.provider)||!target.base_url||!target.encrypted_api_key||!target.customer_url)return state(org,seller,id,'blocked_configuration');
 const allowed=origins('MEDIA_SANDBOX_ORIGINS').filter(o=>origins('MEDIA_ALLOWED_ORIGINS').includes(o));try{baseUrl(target.base_url,allowed);}catch{return state(org,seller,id,'blocked_configuration');}
 const cfg={provider:target.provider as 'silo'|'jellyfin'|'emby',url:target.base_url as string,apiKey:decryptCredential(target.encrypted_api_key,key(),org+':'+target.server_id),allowedOrigins:allowed,expectedUsername:'plixfen_'+id.replaceAll('-','')};
 const scope=[org,seller,id];
 let assignment=(await pool.query('SELECT * FROM sandbox_assignments WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3',scope)).rows[0];
 if(assignment&&assignment.server_id!==target.server_id)return state(org,seller,id,'needs_review');
 if(assignment?.state==='creating'){await pool.query("UPDATE sandbox_assignments SET state='needs_review' WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",scope);return state(org,seller,id,'needs_review');}
 if(assignment?.state==='needs_review'&&!assignment.external_user_id)return state(org,seller,id,'needs_review');
 const certified=target.available&&target.stream_limit_verified&&target.last_discovery_at&&Date.now()-new Date(target.last_discovery_at).getTime()<86400000;
 const allowEnable=Boolean(certified&&desired.policy.enabled&&!desired.policy.missing.length);
 if(!assignment){
  if(cfg.provider==='emby')return state(org,seller,id,'blocked_configuration');
  if(!allowEnable)return state(org,seller,id,certified?'blocked_configuration':'blocked_certification');
  const secret=randomBytes(24).toString('base64url');
  await pool.query("INSERT INTO sandbox_assignments(organisation_id,seller_id,subscription_id,server_id,username,password_box,state) VALUES($1,$2,$3,$4,$5,$6,'pending') ON CONFLICT DO NOTHING",[...scope,target.server_id,cfg.expectedUsername,encryptCredential(secret,key(),context(org,seller,id))]);
  assignment=(await pool.query('SELECT * FROM sandbox_assignments WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3',scope)).rows[0];
 }
 if(!assignment.external_user_id){
  if(cfg.provider==='emby')return state(org,seller,id,'needs_review');
  if(!allowEnable)return state(org,seller,id,'blocked_certification');
  const claimed=await pool.query("UPDATE sandbox_assignments SET state='creating',updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state='pending' RETURNING password_box",scope);if(!claimed.rowCount)return state(org,seller,id,'needs_review');
  try{
   const input={username:cfg.expectedUsername,email:target.email,password:decryptCredential(claimed.rows[0].password_box,key(),context(org,seller,id))};const externalId=cfg.provider==='jellyfin'?await createRestrictedJellyfinIdentity(cfg,input,fetcher):await createRestrictedSiloIdentity(cfg,input,fetcher);
   await pool.query("UPDATE sandbox_assignments SET external_user_id=$4,state='staged',updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3 AND state='creating'",[...scope,externalId]);
   assignment={...assignment,external_user_id:externalId,state:'staged'};
  }catch{await pool.query("UPDATE sandbox_assignments SET state='needs_review',updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",scope);return state(org,seller,id,'needs_review');}
 }
 try{
  // Fresh desired state before applying access. On any lost prerequisite,
  // disable an already managed account instead of claiming convergence.
  const fresh=await resolveDesiredAccess(org,seller,id);
  const current=await pool.query('SELECT available,stream_limit_verified,last_discovery_at,sandbox_only,encrypted_api_key FROM media_servers WHERE organisation_id=$1 AND id=$2',[org,target.server_id]);
  const live=current.rows[0];if(!live||live.encrypted_api_key!==target.encrypted_api_key||!live.sandbox_only)return state(org,seller,id,'needs_review');
  const enable=Boolean(live.available&&live.stream_limit_verified&&live.last_discovery_at&&Date.now()-new Date(live.last_discovery_at).getTime()<86400000&&fresh.policy.enabled&&!fresh.policy.missing.length);
  const wanted={enabled:enable,streams:fresh.policy.streams,libraryIds:enable?fresh.policy.libraryIds:[]};const observed=cfg.provider==='jellyfin'?await applyJellyfinLibraryPolicy(cfg,assignment.external_user_id,wanted,fetcher):await applyVerifiedPolicy(cfg,assignment.external_user_id,wanted,fetcher);
 if(cfg.provider==='jellyfin')await enforceJellyfinStreams(cfg,assignment.external_user_id,enable?fresh.policy.streams:0,fetcher);
  const delivery=enable?'verified':'suspended';
  await pool.query('UPDATE sandbox_assignments SET state=$4,observed_policy=$5,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3',[...scope,delivery,JSON.stringify(observed)]);
  return state(org,seller,id,delivery);
 }catch{await pool.query("UPDATE sandbox_assignments SET state='needs_review',updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",scope);return state(org,seller,id,'needs_review');}
 }finally{if(locked)await lock.query('SELECT pg_advisory_unlock(hashtextextended($1,0))',[lockKey]).catch(()=>{});lock.release();}
}
export async function customerDeliveryStatus(s:Scope){
 const r=await pool.query(`SELECT a.subscription_id,a.state,a.password_box IS NOT NULL AS has_password,v.name FROM sandbox_assignments a
 JOIN commercial_subscriptions sub ON (sub.organisation_id,sub.seller_id,sub.id)=(a.organisation_id,a.seller_id,a.subscription_id)
 JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(sub.organisation_id,sub.seller_id,sub.customer_id)
 JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(sub.organisation_id,sub.seller_id,sub.version_id)
 WHERE a.organisation_id=$1 AND a.seller_id=$2 AND l.user_id=$3`,[s.organisationId,s.sellerId,s.userId]);
 return r.rows.map(x=>({subscriptionId:String(x.subscription_id),state:String(x.state),plan:String(x.name),canReveal:x.state==='verified'&&x.has_password===true}));
}
export async function revealSandboxCredentials(s:Scope,id:string){
 const c=await pool.connect();try{await c.query('BEGIN');
 const r=await c.query(`SELECT a.username,a.password_box,m.customer_url FROM sandbox_assignments a
 JOIN commercial_subscriptions sub ON (sub.organisation_id,sub.seller_id,sub.id)=(a.organisation_id,a.seller_id,a.subscription_id)
 JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(sub.organisation_id,sub.seller_id,sub.customer_id)
 JOIN media_servers m ON (m.organisation_id,m.id)=(a.organisation_id,a.server_id)
 WHERE a.organisation_id=$1 AND a.seller_id=$2 AND a.subscription_id=$3 AND l.user_id=$4 AND a.state='verified' AND a.password_box IS NOT NULL AND (sub.state='paid' OR (sub.state='trial' AND EXISTS(SELECT 1 FROM trial_issuances t WHERE (t.organisation_id,t.seller_id,t.subscription_id)=(sub.organisation_id,sub.seller_id,sub.id) AND t.converted_at IS NULL))) AND sub.period_end>now() AND m.sandbox_only AND NOT EXISTS(SELECT 1 FROM migration_executions e WHERE (e.organisation_id,e.seller_id,e.subscription_id)=(a.organisation_id,a.seller_id,a.subscription_id) AND e.state NOT IN ('completed','rolled_back','recovered')) AND NOT EXISTS(SELECT 1 FROM subscription_access_holds h WHERE (h.organisation_id,h.seller_id,h.subscription_id)=(a.organisation_id,a.seller_id,a.subscription_id) AND h.released_at IS NULL) AND NOT EXISTS(SELECT 1 FROM reseller_agreements r WHERE (r.organisation_id,r.seller_id)=(a.organisation_id,a.seller_id) AND (r.manual_suspended_at IS NOT NULL OR r.status<>'active' OR (r.mode='membership' AND (r.paid_through IS NULL OR r.paid_through<=now())))) FOR UPDATE OF a`,[s.organisationId,s.sellerId,id,s.userId]);
 if(!r.rowCount)throw Error('credentials_unavailable');const row=r.rows[0];
 const password=decryptCredential(row.password_box,key(),context(s.organisationId,s.sellerId,id));await c.query('UPDATE sandbox_assignments SET password_box=NULL WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3',[s.organisationId,s.sellerId,id]);await c.query('COMMIT');return {username:String(row.username),password,url:String(row.customer_url)};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

export async function adoptStagedEmbyAccount(actor:Scope,id:string,externalId:string,fetcher:typeof fetch=fetch){
 if(process.env.ENABLE_PROVIDER_SANDBOX!=='true')throw Error('invalid_form');const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,actor);
 const r=await c.query(`SELECT s.seller_id,s.server_id,m.base_url,m.encrypted_api_key,m.customer_url FROM commercial_subscriptions s JOIN media_servers m ON (m.organisation_id,m.id)=(s.organisation_id,s.server_id) WHERE s.organisation_id=$1 AND s.id=$2 AND s.state='paid' AND s.period_end>now() AND m.provider='emby' AND m.sandbox_only AND m.available AND m.stream_limit_verified AND m.last_discovery_at>now()-interval '1 day' AND (EXISTS(SELECT 1 FROM checkout_intents q JOIN merchant_accounts a ON (a.organisation_id,a.seller_id,a.id)=(q.organisation_id,q.seller_id,q.merchant_id) WHERE (q.organisation_id,q.seller_id,q.subscription_id)=(s.organisation_id,s.seller_id,s.id) AND q.state='settled' AND a.test_mode) OR EXISTS(SELECT 1 FROM manual_grants g WHERE (g.organisation_id,g.seller_id,g.subscription_id)=(s.organisation_id,s.seller_id,s.id))) FOR UPDATE OF s`,[actor.organisationId,id]);if(r.rowCount!==1)throw Error('invalid_form');const target=r.rows[0],scope=[actor.organisationId,target.seller_id,id];
 const l=await c.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired',['sandbox-delivery:'+scope.join(':')]);if(!l.rows[0].acquired)throw Error('invalid_form');
 if(!target.base_url||!target.encrypted_api_key||!target.customer_url||(await c.query('SELECT 1 FROM sandbox_assignments WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3',scope)).rowCount)throw Error('invalid_form');
 const allowed=origins('MEDIA_SANDBOX_ORIGINS').filter(o=>origins('MEDIA_ALLOWED_ORIGINS').includes(o));const config={provider:'emby' as const,url:target.base_url as string,apiKey:decryptCredential(target.encrypted_api_key,key(),actor.organisationId+':'+target.server_id),allowedOrigins:allowed,expectedUsername:'plixfen_'+id.replaceAll('-','')};
 await verifyStagedEmbyAccount(config,externalId,fetcher);
 await c.query("INSERT INTO sandbox_assignments(organisation_id,seller_id,subscription_id,server_id,username,external_user_id,state) VALUES($1,$2,$3,$4,$5,$6,'staged')",[...scope,target.server_id,config.expectedUsername,externalId]);
 await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[scope[0],scope[1],randomUUID(),'emby-adopt:'+id,JSON.stringify({subscriptionId:id})]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'emby.sandbox_account_adopted',$4)",[actor.organisationId,randomUUID(),actor.userId,JSON.stringify({subscriptionId:id})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

// Which subscriptions the worker should look at next. Current ones, and ended ones whose account has not been confirmed switched off yet, are checked every minute. Ended ones that
// are settled only need a daily look: they pile up for ever, and checking them every minute would eventually leave no time for customers who are paying.
export async function dueForReconcile(limit:number):Promise<{organisation_id:string;seller_id:string;id:string}[]>{
 return (await pool.query(`SELECT s.organisation_id,s.seller_id,s.id FROM commercial_subscriptions s LEFT JOIN desired_access d ON (d.organisation_id,d.seller_id,d.subscription_id)=(s.organisation_id,s.seller_id,s.id) LEFT JOIN sandbox_assignments a ON (a.organisation_id,a.seller_id,a.subscription_id)=(s.organisation_id,s.seller_id,s.id)
  WHERE d.updated_at IS NULL OR d.updated_at<now()-CASE WHEN s.state IN ('paid','trial') OR d.delivery_state='pending' OR (a.subscription_id IS NOT NULL AND a.state<>'suspended') THEN interval '1 minute' ELSE interval '1 day' END
  ORDER BY (a.state IS NOT NULL AND a.state<>'suspended' AND s.state NOT IN ('paid','trial')) DESC,d.updated_at NULLS FIRST LIMIT $1`,[limit])).rows;
}
