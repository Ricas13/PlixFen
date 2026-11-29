import {baseUrl} from './media-discovery.ts';
type Config={url:string;apiKey:string;allowedOrigins:readonly string[]};
const normalized=(id:unknown)=>typeof id==='string'&&/^[a-fA-F0-9-]{32,36}$/.test(id)&&/^[a-fA-F0-9]{32}$/.test(id.replaceAll('-',''))?id.replaceAll('-','').toLowerCase():null;
async function get(c:Config,path:string,fetcher:typeof fetch=fetch){return call(c,path,'GET',undefined,fetcher);}
async function call(c:Config,path:string,method:'GET'|'POST',body:unknown,fetcher:typeof fetch=fetch){
 if(!c.apiKey||c.apiKey.length>300||/[\r\n]/.test(c.apiKey))throw Error('invalid_seerr_config');
 const response=await fetcher(baseUrl(c.url,c.allowedOrigins)+path,{...(method==='POST'?{method}:{}),headers:{'X-Api-Key':c.apiKey,Accept:'application/json',...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(response.status===404)return null;if(!response.ok||!response.body)throw Error('seerr_unavailable');
 const reader=response.body.getReader();const chunks:Uint8Array[]=[];let length=0;try{while(true){const r=await reader.read();if(r.done)break;length+=r.value.byteLength;if(length>1024*1024)throw Error('seerr_unavailable');chunks.push(r.value);}}finally{await reader.cancel().catch(()=>{});}return JSON.parse(Buffer.concat(chunks).toString());
}
export async function verifySeerr(c:Config,fetcher:typeof fetch=fetch){
 const user=await get(c,'/api/v1/auth/me',fetcher);if(!user||!Number.isSafeInteger(user.id)||!Number.isSafeInteger(user.permissions)||!(user.permissions&10))throw Error('seerr_not_authorized');
}
export async function observeSeerr(c:Config,externalId:string,expectedName:string,fetcher:typeof fetch=fetch){
 const id=normalized(externalId);if(!id||!/^plixfen_[a-f0-9]{32}$/.test(expectedName))throw Error('invalid_seerr_identity');
 const u=await get(c,'/api/v1/user/jellyfin/'+id,fetcher);if(!u)return {state:'missing' as const,id:null,permissions:null};
 if(normalized(u.jellyfinUserId)!==id||u.jellyfinUsername!==expectedName||!Number.isSafeInteger(u.id)||u.id<=1||!Number.isSafeInteger(u.permissions)||u.permissions<0||u.permissions>2147483647||(u.permissions&30)!==0)return {state:'protected' as const,id:null,permissions:null};
 return {state:'linked' as const,id:Number(u.id),permissions:Number(u.permissions)};
}

// Request quota for one user: GET /api/v1/user/{userId}/quota (official spec: movie/tv objects with days, limit, used,
// remaining, restricted). Values are validated and clamped; the response is never passed through.
export type QuotaPart={days:number;limit:number;used:number;remaining:number;restricted:boolean};
export type SeerrQuota={movie:QuotaPart;tv:QuotaPart};
const num=(x:unknown)=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=1e6?Math.floor(x):0;
export function parseQuota(raw:unknown):SeerrQuota{
 const part=(x:unknown):QuotaPart=>{if(!x||typeof x!=='object')throw Error('seerr_unavailable');const o=x as Record<string,unknown>;return {days:num(o.days),limit:num(o.limit),used:num(o.used),remaining:num(o.remaining),restricted:o.restricted===true};};
 if(!raw||typeof raw!=='object')throw Error('seerr_unavailable');const r=raw as Record<string,unknown>;return {movie:part(r.movie),tv:part(r.tv)};
}
export async function readSeerrQuota(c:Config,seerrUserId:number,fetcher:typeof fetch=fetch){
 if(!Number.isSafeInteger(seerrUserId)||seerrUserId<=1)throw Error('invalid_seerr_identity');
 const body=await get(c,'/api/v1/user/'+seerrUserId+'/quota',fetcher);if(!body)throw Error('seerr_unavailable');return parseQuota(body);
}

// ---- Entitlement enforcement (Seerr/Jellyseerr API v1; endpoints and the Permission enum checked against the official
// OpenAPI spec and server/lib/permissions.ts; not live-tested) ----
// Only two permission values are ever written: 0 (no access, e.g. subscription ended) and REQUEST (32). Administrative
// bits (ADMIN 2, MANAGE_SETTINGS 4, MANAGE_USERS 8, MANAGE_REQUESTS 16) are never granted, and any account that already
// holds one is left untouched ("protected"). Accounts and request history are never deleted.
export const PERMISSION_NONE=0,PERMISSION_REQUEST=32,ADMIN_MASK=30;
export type Quotas={movieLimit:number|null;movieDays:number|null;tvLimit:number|null;tvDays:number|null};
export type EnforceResult={state:'in_sync'|'applied'|'protected';permissions:number};
const intOrNull=(v:unknown)=>v===null||v===undefined?null:Number.isSafeInteger(v)?Number(v):NaN;
// `freshlyImported` is true only for an account PlixFen itself just created via import: Seerr applies its own default
// permissions to imports, which must never be left in place, so administrative bits are removed there. Pre-existing
// accounts holding administrative bits are always left untouched.
export async function enforceSeerrUser(c:Config,seerrUserId:number,desired:number,quotas:Quotas,fetcher:typeof fetch=fetch,opts:{freshlyImported?:boolean}={}):Promise<EnforceResult>{
 if(!Number.isSafeInteger(seerrUserId)||seerrUserId<=1||![PERMISSION_NONE,PERMISSION_REQUEST].includes(desired))throw Error('invalid_seerr_enforcement');
 const read=async()=>{const r=await get(c,'/api/v1/user/'+seerrUserId+'/settings/permissions',fetcher);if(!r||!Number.isSafeInteger(r.permissions)||r.permissions<0||r.permissions>2147483647)throw Error('seerr_unavailable');return Number(r.permissions);};
 const current=await read();if((current&ADMIN_MASK)!==0&&!opts.freshlyImported)return {state:'protected',permissions:current};
 let changed=false;
 if(current!==desired){await call(c,'/api/v1/user/'+seerrUserId+'/settings/permissions','POST',{permissions:desired},fetcher);if(await read()!==desired)throw Error('seerr_enforcement_unverified');changed=true;}
 if(desired===PERMISSION_REQUEST&&[quotas.movieLimit,quotas.movieDays,quotas.tvLimit,quotas.tvDays].some(v=>v!==null)){
  const main=await get(c,'/api/v1/user/'+seerrUserId+'/settings/main',fetcher);if(!main||typeof main!=='object')throw Error('seerr_unavailable');
  const wanted={movieQuotaLimit:quotas.movieLimit,movieQuotaDays:quotas.movieDays,tvQuotaLimit:quotas.tvLimit,tvQuotaDays:quotas.tvDays};
  if(Object.entries(wanted).some(([k,v])=>intOrNull(main[k])!==v)){
   await call(c,'/api/v1/user/'+seerrUserId+'/settings/main','POST',{...main,...wanted},fetcher);
   const after=await get(c,'/api/v1/user/'+seerrUserId+'/settings/main',fetcher);if(Object.entries(wanted).some(([k,v])=>intOrNull(after?.[k])!==v))throw Error('seerr_enforcement_unverified');changed=true;}
 }
 return {state:changed?'applied':'in_sync',permissions:desired};
}
// Imports a Jellyfin-backed user into Jellyseerr (Overseerr's Plex-only API has no such endpoint). The caller must
// immediately enforce safe permissions because Seerr applies its own defaults to imports.
export async function importJellyfinUser(c:Config,externalId:string,fetcher:typeof fetch=fetch){
 const id=normalized(externalId);if(!id)throw Error('invalid_seerr_identity');
 const r=await call(c,'/api/v1/user/import-from-jellyfin','POST',{jellyfinUserIds:[id]},fetcher);
 const users=Array.isArray(r)?r:[];const u=users.find((x:any)=>normalized(x?.jellyfinUserId)===id);
 if(!u||!Number.isSafeInteger(u.id)||u.id<=1)throw Error('seerr_import_unverified');return Number(u.id);
}
