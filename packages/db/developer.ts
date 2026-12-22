import {randomUUID} from 'node:crypto';import {request} from 'node:https';import {lookup as dnsLookup} from 'node:dns/promises';
import {pool,withSystem,withTenant} from './connection.ts';import {hit} from './rate-limit.ts';
import {encryptCredential,decryptCredential} from '../domain/media-discovery.ts';
import {resolvePublic,type Lookup} from '../domain/network.ts';
import {validateWebhookUrl,newSecret,newToken,hashToken,isEvent,signPayload,retryDelayMinutes,EVENTS,MAX_ENDPOINTS,MAX_TOKENS,MAX_FAILURES,type EventType} from '../domain/webhooks.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const key=()=>process.env.AUTH_ENCRYPTION_KEY??'';const ctx=(o:string,s:string,id:string)=>'webhook:'+o+':'+s+':'+id;
export const developerAvailable=()=>/^[a-f0-9]{64}$/i.test(key());
const allowPrivate=()=>process.env.WEBHOOK_ALLOW_PRIVATE_HOSTS==='true';
async function manager(a:Actor){if(!(await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');}
const audit=(org:string,actor:string|null,action:string,meta:Record<string,unknown>)=>pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,$4,$5)",[org,randomUUID(),actor,action,JSON.stringify(meta)]);
// ---------------- API tokens (read only)
export async function createToken(a:Actor,name:string){
 await manager(a);const n=String(name).trim();if(!n||n.length>60||/[\x00-\x1f\x7f<>]/.test(n))throw Error('invalid_form');
 if((await pool.query('SELECT count(*)::int AS n FROM api_tokens WHERE organisation_id=$1 AND seller_id=$2 AND revoked_at IS NULL',[a.organisationId,a.sellerId])).rows[0].n>=MAX_TOKENS)throw Error('too_many');
 const t=newToken();await pool.query('INSERT INTO api_tokens(organisation_id,seller_id,id,name,token_hash,prefix,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[a.organisationId,a.sellerId,randomUUID(),n,t.hash,t.prefix,a.userId]);
 await audit(a.organisationId,a.userId,'api_token.created',{name:n});return t.raw; // shown once; only its hash is kept
}
export async function revokeToken(a:Actor,id:string){await manager(a);const r=await pool.query('UPDATE api_tokens SET revoked_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND revoked_at IS NULL RETURNING 1',[a.organisationId,a.sellerId,id]);if(r.rowCount)await audit(a.organisationId,a.userId,'api_token.revoked',{tokenId:id});}
export async function listTokens(a:Actor){await manager(a);return (await pool.query('SELECT id,name,prefix,created_at,last_used_at,revoked_at FROM api_tokens WHERE organisation_id=$1 AND seller_id=$2 ORDER BY created_at DESC LIMIT 50',[a.organisationId,a.sellerId])).rows;}
export type ApiScope={organisationId:string;sellerId:string;tokenId:string};
// A token acts for the person who made it: when they are no longer staff here, it stops working.
export async function authenticateToken(raw:string):Promise<ApiScope|null>{
 const r=(await withSystem(()=>pool.query('SELECT t.organisation_id,t.seller_id,t.id,t.last_used_at FROM api_tokens t JOIN memberships m ON (m.organisation_id,m.seller_id,m.user_id)=(t.organisation_id,t.seller_id,t.created_by) WHERE t.token_hash=$1 AND t.revoked_at IS NULL AND m.role IN (\'admin\',\'reseller\')',[hashToken(raw)]))).rows[0];if(!r)return null;
 if((await hit('api:'+r.id,60))>120)throw Error('rate_limited');
 if(!r.last_used_at||Date.now()-new Date(r.last_used_at).getTime()>60000)await withSystem(()=>pool.query('UPDATE api_tokens SET last_used_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[r.organisation_id,r.seller_id,r.id]));
 return {organisationId:r.organisation_id,sellerId:r.seller_id,tokenId:r.id};
}
const page=(q:{limit?:number;offset?:number})=>({limit:Math.min(Math.max(Math.trunc(q.limit??50)||50,1),100),offset:Math.min(Math.max(Math.trunc(q.offset??0)||0,0),10000)});
export function apiCustomers(s:ApiScope,q:{limit?:number;offset?:number}={}){const p=page(q);return withTenant(s.organisationId,async()=>(await pool.query("SELECT c.id,c.email,c.display_name AS name,c.created_at,EXISTS(SELECT 1 FROM commercial_subscriptions x WHERE x.organisation_id=c.organisation_id AND x.seller_id=c.seller_id AND x.customer_id=c.id AND x.state IN ('paid','trial') AND x.period_end>now()) AS has_unexpired_plan FROM customer_accounts c WHERE c.organisation_id=$1 AND c.seller_id=$2 AND c.email NOT LIKE '%@deleted.invalid' ORDER BY c.created_at DESC,c.id LIMIT $3 OFFSET $4",[s.organisationId,s.sellerId,p.limit,p.offset])).rows);}
export function apiPayments(s:ApiScope,q:{limit?:number;offset?:number}={}){const p=page(q);return withTenant(s.organisationId,async()=>(await pool.query("SELECT t.id,t.amount_minor::text AS amount_minor,t.currency,t.settled_at,m.provider FROM payment_transactions t JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(t.organisation_id,t.seller_id,t.merchant_id) WHERE t.organisation_id=$1 AND t.seller_id=$2 ORDER BY t.settled_at DESC,t.id LIMIT $3 OFFSET $4",[s.organisationId,s.sellerId,p.limit,p.offset])).rows);}
export function apiMe(s:ApiScope){return withTenant(s.organisationId,async()=>({organisation:(await pool.query('SELECT name FROM organisations WHERE id=$1',[s.organisationId])).rows[0]?.name??'',sellerId:s.sellerId,scope:'read'}));}
// ---------------- webhook endpoints
export async function addEndpoint(a:Actor,rawUrl:string,events:string[],deps:{lookup?:Lookup}={}){
 await manager(a);if(!developerAvailable())throw Error('not_available');const url=validateWebhookUrl(rawUrl);
 const ev=[...new Set(events)].filter(isEvent);if(!ev.length)throw Error('invalid_form');
 await resolvePublic(new URL(url).hostname,deps.lookup??realLookup,allowPrivate()); // refuse names that point inside the network now; checked again on every send
 if((await pool.query('SELECT count(*)::int AS n FROM webhook_endpoints WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId])).rows[0].n>=MAX_ENDPOINTS)throw Error('too_many');
 const id=randomUUID(),secret=newSecret();await pool.query('INSERT INTO webhook_endpoints(organisation_id,seller_id,id,url,secret_box,events,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[a.organisationId,a.sellerId,id,url,encryptCredential(secret,key(),ctx(a.organisationId,a.sellerId,id)),ev,a.userId]);
 for(const kind of ev)await pool.query('INSERT INTO webhook_cursors(organisation_id,seller_id,endpoint_id,event_type,at,after_id,floor_at) VALUES($1,$2,$3,$4,now(),$5,now())',[a.organisationId,a.sellerId,id,kind,NIL]);
 await audit(a.organisationId,a.userId,'webhook.added',{endpointId:id,host:new URL(url).hostname});return {id,secret};
}
export async function removeEndpoint(a:Actor,id:string){await manager(a);if((await pool.query('DELETE FROM webhook_endpoints WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[a.organisationId,a.sellerId,id])).rowCount)await audit(a.organisationId,a.userId,'webhook.removed',{endpointId:id});}
export async function setEndpointEnabled(a:Actor,id:string,on:boolean){await manager(a);await pool.query('UPDATE webhook_endpoints SET enabled=$4,failures=0,disabled_reason=NULL WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[a.organisationId,a.sellerId,id,on]);
 // Turning it back on starts from now: events from while it was off are not replayed.
 if(on)await pool.query('UPDATE webhook_cursors SET at=now(),floor_at=now(),after_id=$4 WHERE organisation_id=$1 AND seller_id=$2 AND endpoint_id=$3',[a.organisationId,a.sellerId,id,NIL]);}
export async function listEndpoints(a:Actor){await manager(a);return (await pool.query("SELECT e.id,e.url,e.events,e.enabled,e.disabled_reason,e.failures,(SELECT count(*)::int FROM webhook_deliveries d WHERE (d.organisation_id,d.seller_id,d.endpoint_id)=(e.organisation_id,e.seller_id,e.id) AND d.state='sent') AS sent,(SELECT count(*)::int FROM webhook_deliveries d WHERE (d.organisation_id,d.seller_id,d.endpoint_id)=(e.organisation_id,e.seller_id,e.id) AND d.state IN ('queued','sending')) AS waiting,(SELECT count(*)::int FROM webhook_deliveries d WHERE (d.organisation_id,d.seller_id,d.endpoint_id)=(e.organisation_id,e.seller_id,e.id) AND d.state='abandoned') AS abandoned FROM webhook_endpoints e WHERE e.organisation_id=$1 AND e.seller_id=$2 ORDER BY e.created_at",[a.organisationId,a.sellerId])).rows;}
export async function queueTest(a:Actor,id:string){await manager(a);const e=(await pool.query('SELECT 1 FROM webhook_endpoints WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[a.organisationId,a.sellerId,id])).rowCount;if(!e)throw Error('forbidden');await queue(a.organisationId,a.sellerId,id,'webhook.test',{message:'This is a test event from PlixFen.'});}
async function queue(org:string,seller:string,endpoint:string,type:string,data:Record<string,unknown>,sourceKey:string|null=null){
 const id=randomUUID();await pool.query('INSERT INTO webhook_deliveries(organisation_id,seller_id,id,endpoint_id,event_type,payload,source_key) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[org,seller,id,endpoint,type,JSON.stringify({id,type,created:new Date().toISOString(),data}),sourceKey]);
}
// ---------------- worker: turn new rows into events, then deliver them
// Each source returns rows as (id, at, data) in (at,id) order. Reading is by compound keyset: "after this (timestamp, id)", never by offset, so rows that share a
// timestamp can straddle a page boundary without being skipped, and a page is never shifted by rows added while reading.
const SCAN:Record<EventType,string>={
 'payment.settled':"SELECT t.id,t.settled_at AS at,jsonb_build_object('paymentId',t.id,'amountMinor',t.amount_minor::text,'currency',t.currency) AS data FROM payment_transactions t WHERE t.organisation_id=$1 AND t.seller_id=$2 AND (t.settled_at,t.id)>($3,$4) AND NOT EXISTS(SELECT 1 FROM webhook_deliveries d WHERE d.organisation_id=$1 AND d.seller_id=$2 AND d.endpoint_id=$6 AND d.source_key='payment.settled:'||t.id) ORDER BY t.settled_at,t.id LIMIT $5",
 'customer.created':"SELECT c.id,c.created_at AS at,jsonb_build_object('customerId',c.id,'email',c.email) AS data FROM customer_accounts c WHERE c.organisation_id=$1 AND c.seller_id=$2 AND (c.created_at,c.id)>($3,$4) AND c.email NOT LIKE '%@deleted.invalid' AND NOT EXISTS(SELECT 1 FROM webhook_deliveries d WHERE d.organisation_id=$1 AND d.seller_id=$2 AND d.endpoint_id=$6 AND d.source_key='customer.created:'||c.id) ORDER BY c.created_at,c.id LIMIT $5",
 'payment.exception':"SELECT x.id,x.created_at AS at,jsonb_build_object('exceptionId',x.id,'kind',x.kind,'code',x.code,'amountMinor',x.amount_minor::text,'currency',x.currency) AS data FROM payment_exceptions x WHERE x.organisation_id=$1 AND x.seller_id=$2 AND (x.created_at,x.id)>($3,$4) AND NOT EXISTS(SELECT 1 FROM webhook_deliveries d WHERE d.organisation_id=$1 AND d.seller_id=$2 AND d.endpoint_id=$6 AND d.source_key='payment.exception:'||x.id) ORDER BY x.created_at,x.id LIMIT $5"};
const NIL='00000000-0000-0000-0000-000000000000';
// A transaction that started earlier can commit after a scan has already passed its timestamp. So every pass starts LOOKBACK before the saved position; events already queued
// are recognised by their fixed key (one delivery per event and endpoint) and skipped. Statements are limited to 10 seconds, so 15 minutes is far more than a commit can lag.
export const WEBHOOK_LOOKBACK_MS=15*60*1000;
export async function scanWebhookEvents(opts:{pageSize?:number;lookbackMs?:number;maxPages?:number}={}){
 const pageSize=Math.min(Math.max(Math.trunc(opts.pageSize??200)||200,1),1000),lookback=opts.lookbackMs??WEBHOOK_LOOKBACK_MS,maxPages=opts.maxPages??100;
 const cursors=(await pool.query('SELECT c.organisation_id,c.seller_id,c.endpoint_id,c.event_type,c.at,c.after_id,c.floor_at FROM webhook_cursors c JOIN webhook_endpoints e ON (e.organisation_id,e.seller_id,e.id)=(c.organisation_id,c.seller_id,c.endpoint_id) WHERE e.enabled')).rows;
 for(const cur of cursors){if(!isEvent(cur.event_type))continue;
  let at:Date=new Date(Math.max(new Date(cur.at).getTime()-lookback,new Date(cur.floor_at).getTime())),after:string=NIL,high={at:new Date(cur.at),id:cur.after_id as string};
  for(let page=0;page<maxPages;page++){
   const rows=(await pool.query(SCAN[cur.event_type as EventType],[cur.organisation_id,cur.seller_id,at,after,pageSize,cur.endpoint_id])).rows;
   for(const r of rows)await queue(cur.organisation_id,cur.seller_id,cur.endpoint_id,cur.event_type,r.data,cur.event_type+':'+r.id);
   if(rows.length){const last=rows[rows.length-1];at=new Date(last.at);after=last.id;
    // Progress is saved after every page, and only ever moves forward.
    if(at>high.at||(+at===+high.at&&after>high.id)){high={at,id:after};await pool.query('UPDATE webhook_cursors SET at=$5,after_id=$6 WHERE organisation_id=$1 AND seller_id=$2 AND endpoint_id=$3 AND event_type=$4',[cur.organisation_id,cur.seller_id,cur.endpoint_id,cur.event_type,high.at,high.id]);}}
   if(rows.length<pageSize)break;}}
}
const realLookup:Lookup=async h=>(await dnsLookup(h,{all:true})) as {address:string;family:number}[];
type PostDeps={lookup:Lookup;allowPrivate:boolean;ca?:string|Buffer;deadlineMs?:number};
export type Post=(url:string,body:string,headers:Record<string,string>,deps:PostDeps)=>Promise<number>;
// The address is checked and then connected to by that same address (no second lookup), and no redirects are followed. The whole exchange has one deadline, and only the status line is
// waited for: an idle timeout alone would let a receiver that trickles a byte at a time hold the worker (and so every other seller) for as long as it liked.
export const safePost:Post=async(url,body,headers,deps)=>{
 const u=new URL(url);const ip=await resolvePublic(u.hostname,deps.lookup,deps.allowPrivate);
 return new Promise<number>((resolve,reject)=>{
  const req=request({host:ip,port:u.port||443,path:u.pathname+u.search,method:'POST',servername:u.hostname,...(deps.ca?{ca:deps.ca}:{}),headers:{...headers,Host:u.host,'Content-Length':String(Buffer.byteLength(body)),'Content-Type':'application/json','User-Agent':'PlixFen-Webhooks/1'}},res=>{clearTimeout(timer);resolve(res.statusCode??0);res.destroy();});
  const timer=setTimeout(()=>req.destroy(Error('timeout')),deps.deadlineMs??5000);req.on('error',e=>{clearTimeout(timer);reject(e);});req.end(body);});
};
export async function deliverWebhooks(deps:{post?:Post;lookup?:Lookup;batch?:number}={}){
 await pool.query("UPDATE webhook_deliveries SET state='queued',lease_until=NULL WHERE state='sending' AND lease_until<=now()");
 const rows=(await pool.query("WITH due AS(SELECT d.organisation_id,d.seller_id,d.id FROM webhook_deliveries d JOIN webhook_endpoints e ON (e.organisation_id,e.seller_id,e.id)=(d.organisation_id,d.seller_id,d.endpoint_id) WHERE d.state='queued' AND d.next_attempt_at<=now() AND (e.enabled OR d.event_type='webhook.test') ORDER BY d.next_attempt_at LIMIT $1 FOR UPDATE OF d SKIP LOCKED) UPDATE webhook_deliveries d SET state='sending',lease_until=now()+interval '1 minute',attempts=d.attempts+1 FROM due WHERE (d.organisation_id,d.seller_id,d.id)=(due.organisation_id,due.seller_id,due.id) RETURNING d.*",[deps.batch??20])).rows;
 await Promise.all(rows.map(async d=>{let status:number|null=null,err:string|null=null;
  try{const e=(await pool.query('SELECT url,secret_box FROM webhook_endpoints WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[d.organisation_id,d.seller_id,d.endpoint_id])).rows[0];if(!e)throw Error('gone');
   const secret=decryptCredential(e.secret_box,key(),ctx(d.organisation_id,d.seller_id,d.endpoint_id)),ts=String(Math.floor(Date.now()/1000));
   status=await (deps.post??safePost)(e.url,d.payload,{'X-PlixFen-Event':d.event_type,'X-PlixFen-Delivery':d.id,'X-PlixFen-Timestamp':ts,'X-PlixFen-Signature':signPayload(secret,ts,d.payload)},{lookup:deps.lookup??realLookup,allowPrivate:allowPrivate()});
   if(status<200||status>=300)err='http_'+status;}
  catch(x){err=x instanceof Error&&/^(host_not_public|invalid_host|host_must_be_a_name|host_not_found|timeout)$/.test(x.message)?x.message:'connection_failed';}
  if(!err){await pool.query("UPDATE webhook_deliveries SET state='sent',delivered_at=now(),last_status=$4,last_error=NULL,lease_until=NULL WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[d.organisation_id,d.seller_id,d.id,status]);await pool.query('UPDATE webhook_endpoints SET failures=0 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[d.organisation_id,d.seller_id,d.endpoint_id]);}
  else{const wait=retryDelayMinutes(d.attempts);await pool.query("UPDATE webhook_deliveries SET state=$4,last_status=$5,last_error=$6,lease_until=NULL,next_attempt_at=now()+make_interval(mins=>$7) WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[d.organisation_id,d.seller_id,d.id,wait===null?'abandoned':'queued',status,err,wait??0]);
   await pool.query("UPDATE webhook_endpoints SET failures=failures+1,enabled=CASE WHEN failures+1>=$4 THEN false ELSE enabled END,disabled_reason=CASE WHEN failures+1>=$4 THEN 'Switched off after repeated failures' ELSE disabled_reason END WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[d.organisation_id,d.seller_id,d.endpoint_id,MAX_FAILURES]);}}));
 return rows.length;
}
export {EVENTS};
