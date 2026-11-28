import {baseUrl} from './media-discovery.ts';
import type {DesiredPolicy} from './providers.ts';
type Config={provider:'silo'|'emby'|'jellyfin';url:string;apiKey:string;allowedOrigins:readonly string[];expectedUsername?:string};
type RecordValue=Record<string,unknown>;
const asRecord=(x:unknown):RecordValue=>{if(!x||typeof x!=='object'||Array.isArray(x))throw Error('invalid_policy_response');return x as RecordValue;};
function validatePolicy(p:DesiredPolicy){if(!Number.isSafeInteger(p.streams)||p.streams<1||!Array.isArray(p.libraryIds)||new Set(p.libraryIds).size!==p.libraryIds.length||p.libraryIds.some(x=>typeof x!=='string'||!x||x.length>500))throw Error('invalid_policy');}
function ids(x:unknown){if(!Array.isArray(x)||x.some(v=>typeof v!=='string'||!v))throw Error('invalid_policy_response');return x as string[];}
const equal=(a:readonly string[],b:readonly string[])=>JSON.stringify([...a].sort())===JSON.stringify([...b].sort());
function accountId(id:string,provider:Config['provider']){if(!(provider==='silo'?/^[1-9]\d*$/:/^[a-fA-F0-9-]{16,64}$/).test(id))throw Error('invalid_account_id');return id;}
function endpoint(c:Config,id:string){return c.provider==='silo'?'/api/v2/admin/users/'+accountId(id,c.provider):'/Users/'+accountId(id,c.provider);}
async function request(c:Config,path:string,method:string,body:unknown,fetcher:typeof fetch,etag?:string){
 const url=baseUrl(c.url,c.allowedOrigins)+path;
 const headers=new Headers(c.provider==='silo'?{Authorization:'Bearer '+c.apiKey}:{'X-Emby-Token':c.apiKey});headers.set('Accept','application/json');
 if(body!==undefined)headers.set('Content-Type','application/json');if(etag)headers.set('If-Match',etag);
 const r=await fetcher(url,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(r.status===412)throw Error('provider_revision_conflict');if(!r.ok)throw Error('provider_request_failed');return r;
}
async function snapshot(c:Config,id:string,fetcher:typeof fetch){const r=await request(c,endpoint(c,id),'GET',undefined,fetcher);const body=asRecord(await r.json());
 if(c.provider==='silo'){if(String(body.id)!==id||body.role!=='user'||body.is_owner===true||(c.expectedUsername!==undefined&&body.username!==c.expectedUsername))throw Error('protected_account');const etag=r.headers.get('ETag');if(!etag||etag==='*'||etag.startsWith('W/'))throw Error('provider_revision_missing');return {body,etag};}
 if(body.Id!==id)throw Error('provider_identity_mismatch');const p=asRecord(body.Policy);if(p.IsAdministrator!==false)throw Error('protected_account');return {body:p,etag:undefined};
}
export async function applyVerifiedPolicy(c:Config,id:string,desired:DesiredPolicy,fetcher:typeof fetch=fetch){
 validatePolicy(desired);
 // Jellyfin has no verified native playback-count equivalent. Never replace
 // a simultaneous-playback restriction with MaxActiveSessions.
 if(c.provider==='jellyfin')throw Error('stream_enforcement_unverified');
 const before=await snapshot(c,id,fetcher);
 if(c.provider==='silo'){
  await request(c,endpoint(c,id),'PUT',{enabled:desired.enabled,max_streams:desired.streams,library_ids:[...desired.libraryIds],download_allowed:false,requests_allowed:false},fetcher,before.etag);
 }else{
  // Emby uses a full policy replacement. Preserve unrelated fields and refuse
  // administrator accounts rather than changing their role.
  await request(c,endpoint(c,id)+'/Policy','POST',{...before.body,IsDisabled:!desired.enabled,EnableAllFolders:false,EnabledFolders:[...desired.libraryIds],SimultaneousStreamLimit:desired.streams,EnableContentDeletion:false,EnableContentDownloading:false,EnableLiveTvManagement:false,EnablePublicSharing:false},fetcher);
 }
 const after=(await snapshot(c,id,fetcher)).body;
 const observed=c.provider==='silo'?{enabled:after.enabled,streams:after.max_streams,libraryIds:ids(after.library_ids)}:{enabled:after.IsDisabled===false,streams:after.SimultaneousStreamLimit,libraryIds:ids(after.EnabledFolders)};
 if(observed.enabled!==desired.enabled||observed.streams!==desired.streams||!equal(observed.libraryIds,desired.libraryIds)||(c.provider==='emby'&&after.EnableAllFolders!==false))throw Error('policy_not_converged');
 return {enabled:desired.enabled,streams:desired.streams,libraryIds:[...observed.libraryIds]};
}
export async function createRestrictedSiloIdentity(c:Config,input:{username:string;email:string;password:string},fetcher:typeof fetch=fetch){
 if(c.provider!=='silo')throw Error('provider_create_not_certified');
 if(!/^plixfen_[a-f0-9]{32}$/.test(input.username)||!/^\S+@\S+\.\S+$/.test(input.email)||input.password.length<24||Buffer.byteLength(input.password)>72)throw Error('invalid_provisioning_identity');
 // Initial account has explicit zero library access and a strong, undisclosed
 // password. Do not retry this non-idempotent create on an ambiguous outcome.
 const r=await request(c,'/api/v2/admin/users','POST',{username:input.username,email:input.email,password:input.password,require_password_change:true,role:'user',library_ids:[],max_streams:1,download_allowed:false,requests_allowed:false,create_default_profile:true},fetcher);
 const body=asRecord(await r.json());return accountId(String(body.id),'silo');
}

export async function createRestrictedSiloAccount(c:Config,input:{username:string;email:string;password:string},fetcher:typeof fetch=fetch){const id=await createRestrictedSiloIdentity(c,input,fetcher);const state=await applyVerifiedPolicy(c,id,{enabled:false,streams:1,libraryIds:[]},fetcher);return {externalId:id,observed:state};}
