import {randomUUID} from 'node:crypto';import {pool} from './connection.ts';import {baseUrl,encryptCredential,decryptCredential} from '../domain/media-discovery.ts';import {verifySeerr,observeSeerr,readSeerrQuota,type SeerrQuota} from '../domain/seerr.ts';import {requireAdmin} from './operations.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const master=()=>process.env.MEDIA_ENCRYPTION_KEY??'';
const allowed=()=> (process.env.SEERR_ALLOWED_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean);
const context=(org:string,server:string)=>'seerr:'+org+':'+server;
export const seerrEnabled=()=>process.env.ENABLE_SEERR_SANDBOX==='true'&&/^[a-f0-9]{64}$/i.test(master());
export async function configureSeerr(a:Actor,server:string,url:string,key:string,fetcher:typeof fetch=fetch){
 if(!seerrEnabled())throw Error('forbidden');const base=baseUrl(url,allowed());const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,a);const s=await c.query("SELECT 1 FROM media_servers WHERE organisation_id=$1 AND id=$2 AND provider='jellyfin' AND sandbox_only FOR UPDATE",[a.organisationId,server]);if(!s.rowCount)throw Error('invalid_form');
 await verifySeerr({url:base,apiKey:key,allowedOrigins:allowed()},fetcher);
 await c.query("INSERT INTO seerr_instances(organisation_id,server_id,base_url,credential_box) VALUES($1,$2,$3,$4) ON CONFLICT(organisation_id,server_id) DO UPDATE SET base_url=excluded.base_url,credential_box=excluded.credential_box,enabled=true,revision=seerr_instances.revision+1,configured_at=now()",[a.organisationId,server,base,encryptCredential(key,master(),context(a.organisationId,server))]);await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'seerr.configured',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({serverId:server})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function disableSeerr(a:Actor,server:string){if(!seerrEnabled())throw Error('forbidden');const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,a);await c.query('UPDATE seerr_instances SET enabled=false,revision=revision+1 WHERE organisation_id=$1 AND server_id=$2',[a.organisationId,server]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function refreshSeerrAccounts(fetcher:typeof fetch=fetch){
 if(!seerrEnabled())return;
 const rows=await pool.query(`SELECT a.organisation_id,a.seller_id,a.subscription_id,a.server_id,a.external_user_id,a.username,i.base_url,i.credential_box,i.revision FROM sandbox_assignments a JOIN seerr_instances i ON (i.organisation_id,i.server_id)=(a.organisation_id,a.server_id) JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.id)=(a.organisation_id,a.seller_id,a.subscription_id) LEFT JOIN seerr_account_observations o ON (o.organisation_id,o.seller_id,o.subscription_id)=(a.organisation_id,a.seller_id,a.subscription_id) WHERE i.enabled AND a.external_user_id IS NOT NULL AND a.state='verified' AND s.provider='jellyfin' AND s.state IN ('paid','trial') AND s.period_end>now() AND (o.checked_at IS NULL OR o.checked_at<now()-interval '10 minutes' OR o.instance_revision<>i.revision OR o.external_user_id<>a.external_user_id) ORDER BY o.checked_at NULLS FIRST LIMIT 5`);
 for(const r of rows.rows){let state='unavailable',id:number|null=null,permissions:number|null=null;try{const result=await observeSeerr({url:r.base_url,apiKey:decryptCredential(r.credential_box,master(),context(r.organisation_id,r.server_id)),allowedOrigins:allowed()},r.external_user_id,r.username,fetcher);state=result.state;id=result.id;permissions=result.permissions;}catch{/* Store only normalized state, never raw remote response or key. */}
 await pool.query("INSERT INTO seerr_account_observations(organisation_id,seller_id,subscription_id,server_id,external_user_id,instance_revision,state,seerr_user_id,permissions) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(organisation_id,seller_id,subscription_id) DO UPDATE SET server_id=excluded.server_id,external_user_id=excluded.external_user_id,instance_revision=excluded.instance_revision,state=excluded.state,seerr_user_id=excluded.seerr_user_id,permissions=excluded.permissions,checked_at=now()",[r.organisation_id,r.seller_id,r.subscription_id,r.server_id,r.external_user_id,r.revision,state,id,permissions]);}
}
export async function seerrOverview(a:Actor){const c=await pool.connect();try{await requireAdmin(c,a);return {instances:(await c.query("SELECT m.id,m.location,i.base_url,i.enabled,i.enforce,i.movie_quota_limit,i.movie_quota_days,i.tv_quota_limit,i.tv_quota_days FROM media_servers m LEFT JOIN seerr_instances i ON (i.organisation_id,i.server_id)=(m.organisation_id,m.id) WHERE m.organisation_id=$1 AND m.provider='jellyfin' AND m.sandbox_only ORDER BY m.location",[a.organisationId])).rows,observations:(await c.query("SELECT m.location,o.state,o.enforcement_state,o.checked_at,count(*) OVER(PARTITION BY o.server_id,o.state) AS total FROM seerr_account_observations o JOIN media_servers m ON (m.organisation_id,m.id)=(o.organisation_id,o.server_id) WHERE o.organisation_id=$1 ORDER BY o.checked_at DESC LIMIT 100",[a.organisationId])).rows};}finally{c.release();}}
const linkedFrom=` FROM customer_user_links l JOIN memberships u ON (u.organisation_id,u.seller_id,u.user_id)=(l.organisation_id,l.seller_id,l.user_id) JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.customer_id)=(l.organisation_id,l.seller_id,l.customer_id) JOIN sandbox_assignments a ON (a.organisation_id,a.seller_id,a.subscription_id)=(s.organisation_id,s.seller_id,s.id) JOIN seerr_instances i ON (i.organisation_id,i.server_id)=(a.organisation_id,a.server_id) JOIN seerr_account_observations o ON (o.organisation_id,o.seller_id,o.subscription_id,o.server_id,o.external_user_id,o.instance_revision)=(a.organisation_id,a.seller_id,a.subscription_id,a.server_id,a.external_user_id,i.revision) JOIN media_servers m ON (m.organisation_id,m.id)=(a.organisation_id,a.server_id) JOIN desired_access d ON (d.organisation_id,d.seller_id,d.subscription_id)=(s.organisation_id,s.seller_id,s.id) WHERE l.organisation_id=$1 AND l.seller_id=$2 AND l.user_id=$3 AND u.role='customer' AND s.state IN ('paid','trial') AND s.period_end>now() AND a.state='verified' AND d.delivery_state='verified' AND i.enabled AND o.state='linked' AND o.checked_at>now()-interval '30 minutes' AND (o.permissions & (32|262144|524288))<>0`;
export async function customerSeerrLinks(a:Actor){
 if(!seerrEnabled())return [];
 return (await pool.query(`SELECT DISTINCT i.base_url,m.location${linkedFrom}`,[a.organisationId,a.sellerId,a.userId])).rows.filter(r=>{try{baseUrl(r.base_url,allowed());return true;}catch{return false;}});
}
// Live request quota for the signed-in customer's linked Seerr accounts (read-only; Seerr remains the source of truth).
export async function customerSeerrQuota(a:Actor,fetcher:typeof fetch=fetch){
 if(!seerrEnabled())return [];
 const rows=(await pool.query(`SELECT DISTINCT i.organisation_id,i.server_id,i.base_url,i.credential_box,m.location,o.seerr_user_id${linkedFrom}`,[a.organisationId,a.sellerId,a.userId])).rows;
 const out:{location:string;quota:SeerrQuota}[]=[];
 for(const r of rows){if(!Number.isSafeInteger(r.seerr_user_id))continue;try{const quota=await readSeerrQuota({url:r.base_url,apiKey:decryptCredential(r.credential_box,master(),context(r.organisation_id,r.server_id)),allowedOrigins:allowed()},r.seerr_user_id,fetcher);out.push({location:r.location,quota});}catch{/* quota is informational; never show raw errors */}}
 return out;
}
// ---- Entitlement enforcement (opt-in per instance) ----
import {enforceSeerrUser,importJellyfinUser,PERMISSION_NONE,PERMISSION_REQUEST,type Quotas} from '../domain/seerr.ts';
import {resolveDesiredAccess} from './operations.ts';
export async function configureSeerrPolicy(a:Actor,server:string,input:{enforce:boolean;movieLimit:number|null;movieDays:number|null;tvLimit:number|null;tvDays:number|null}){
 if(!seerrEnabled())throw Error('forbidden');
 const ok=(v:number|null,max:number,min:number)=>v===null||(Number.isInteger(v)&&v>=min&&v<=max);
 if(!ok(input.movieLimit,100000,0)||!ok(input.tvLimit,100000,0)||!ok(input.movieDays,365,1)||!ok(input.tvDays,365,1)||((input.movieLimit===null)!==(input.movieDays===null))||((input.tvLimit===null)!==(input.tvDays===null)))throw Error('invalid_form');
 const c=await pool.connect();try{await c.query('BEGIN');await requireAdmin(c,a);
  const r=await c.query('UPDATE seerr_instances SET enforce=$3,movie_quota_limit=$4,movie_quota_days=$5,tv_quota_limit=$6,tv_quota_days=$7,revision=revision+1 WHERE organisation_id=$1 AND server_id=$2',[a.organisationId,server,input.enforce,input.movieLimit,input.movieDays,input.tvLimit,input.tvDays]);if(!r.rowCount)throw Error('invalid_form');
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'seerr.policy_saved',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({serverId:server,enforce:input.enforce})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
// Worker: makes Seerr permissions follow the subscription's desired access. Suspension sets permissions to NONE (the
// account and its request history are kept); restoration sets REQUEST again. Every write is verified by readback.
export async function enforceSeerrEntitlements(fetcher:typeof fetch=fetch){
 if(!seerrEnabled())return 0;
 const rows=await pool.query(`SELECT o.organisation_id,o.seller_id,o.subscription_id,o.server_id,o.external_user_id,o.seerr_user_id,o.state,a.username,i.base_url,i.credential_box,i.movie_quota_limit,i.movie_quota_days,i.tv_quota_limit,i.tv_quota_days FROM seerr_account_observations o JOIN seerr_instances i ON (i.organisation_id,i.server_id)=(o.organisation_id,o.server_id) JOIN sandbox_assignments a ON (a.organisation_id,a.seller_id,a.subscription_id)=(o.organisation_id,o.seller_id,o.subscription_id) WHERE i.enabled AND i.enforce AND o.state IN ('linked','missing') AND (o.enforced_at IS NULL OR o.enforced_at<now()-interval '10 minutes' OR o.instance_revision<>i.revision) ORDER BY o.enforced_at NULLS FIRST LIMIT 10`);
 let n=0;
 for(const r of rows.rows){
  const quotas:Quotas={movieLimit:r.movie_quota_limit,movieDays:r.movie_quota_days,tvLimit:r.tv_quota_limit,tvDays:r.tv_quota_days};
  let state:'in_sync'|'applied'|'protected'|'failed'='failed',desired=PERMISSION_NONE,seerrId:number|null=r.seerr_user_id,linked=r.state==='linked',fresh=false;
  try{
   const cfg={url:r.base_url as string,apiKey:decryptCredential(r.credential_box,master(),context(r.organisation_id,r.server_id)),allowedOrigins:allowed()};
   desired=(await resolveDesiredAccess(r.organisation_id,r.seller_id,r.subscription_id)).policy.enabled?PERMISSION_REQUEST:PERMISSION_NONE;
   if(!linked){if(desired!==PERMISSION_REQUEST){
    // Nothing to do, but note that we looked: unmarked rows sort first, and enough of them would keep every other customer from ever being reached.
    await pool.query('UPDATE seerr_account_observations SET enforced_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3',[r.organisation_id,r.seller_id,r.subscription_id]);continue;}
   seerrId=await importJellyfinUser(cfg,r.external_user_id,fetcher);linked=true;fresh=true;}
   state=(await enforceSeerrUser(cfg,Number(seerrId),desired,quotas,fetcher,{freshlyImported:fresh})).state;
  }catch{state='failed';}
  await pool.query("UPDATE seerr_account_observations SET desired_permissions=$4,enforcement_state=$5,enforced_at=now(),state=CASE WHEN $6 THEN 'linked' ELSE state END,seerr_user_id=coalesce($7,seerr_user_id),permissions=CASE WHEN $5 IN ('in_sync','applied') THEN $4 ELSE permissions END,instance_revision=(SELECT revision FROM seerr_instances i WHERE (i.organisation_id,i.server_id)=($1,$8)) WHERE organisation_id=$1 AND seller_id=$2 AND subscription_id=$3",[r.organisation_id,r.seller_id,r.subscription_id,desired,state==='protected'?'protected':state,linked,seerrId,r.server_id]);
  if(state==='applied')n++;
 }
 return n;
}
