import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {decryptCredential} from '../domain/media-discovery.ts';
import {listStreams,controlStream,streamCapabilities,type Stream,type StreamAction,type StreamProvider} from '../domain/streams.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const allowed=()=> (process.env.MEDIA_ALLOWED_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean);
const master=()=>process.env.MEDIA_ENCRYPTION_KEY??'';
async function admin(a:Actor){const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[a.organisationId,a.sellerId,a.userId]);if(!m.rowCount)throw Error('forbidden');}
async function server(a:Actor,id:string){const r=await pool.query("SELECT id,provider,location,base_url,encrypted_api_key FROM media_servers WHERE organisation_id=$1 AND id=$2 AND available AND encrypted_api_key IS NOT NULL AND base_url IS NOT NULL",[a.organisationId,id]);if(!r.rowCount)throw Error('server_not_found');return r.rows[0];}
const cfg=(a:Actor,r:any)=>({provider:r.provider as StreamProvider,url:r.base_url as string,apiKey:decryptCredential(r.encrypted_api_key,master(),a.organisationId+':'+r.id),allowedOrigins:allowed()});
export type ServerStreams={serverId:string;location:string;provider:StreamProvider;actions:readonly StreamAction[];streams:Stream[];error?:string};
export async function liveStreams(a:Actor,fetcher:typeof fetch=fetch):Promise<ServerStreams[]>{
 await admin(a);
 const rows=(await pool.query("SELECT id,provider,location,base_url,encrypted_api_key FROM media_servers WHERE organisation_id=$1 AND available AND encrypted_api_key IS NOT NULL AND base_url IS NOT NULL ORDER BY provider,location",[a.organisationId])).rows;
 return Promise.all(rows.map(async r=>{const base={serverId:r.id as string,location:r.location as string,provider:r.provider as StreamProvider,actions:streamCapabilities[r.provider as StreamProvider]??[]};
  if(!base.actions.length)return {...base,streams:[],error:'Live stream control is not available for this provider.'};
  // Only a normalised failure is shown; remote responses and keys never reach the page.
  try{return {...base,streams:await listStreams(cfg(a,r),fetcher)};}catch{return {...base,streams:[],error:'Could not read sessions from this server.'};}}));
}
export async function streamAction(a:Actor,serverId:string,sessionId:string,action:StreamAction,text:string|undefined,fetcher:typeof fetch=fetch){
 await admin(a);const r=await server(a,serverId);
 let outcome:{action:StreamAction;messageEndsStream:boolean};
 try{outcome=await controlStream(cfg(a,r),sessionId,action,text,fetcher);}
 catch(e){await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'stream.action_failed',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({serverId,streamAction:action,reason:String((e as Error).message).slice(0,60)})]);throw e;}
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,$4,$5)",[a.organisationId,randomUUID(),a.userId,'stream.'+action,JSON.stringify({serverId,provider:r.provider,message:action==='message'?String(text).slice(0,200):undefined,endedStream:action==='stop'||outcome.messageEndsStream})]);
 return outcome;
}
