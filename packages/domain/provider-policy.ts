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
 if(body.Id!==id||(c.expectedUsername!==undefined&&body.Name!==c.expectedUsername))throw Error('provider_identity_mismatch');const p=asRecord(body.Policy);if(p.IsAdministrator!==false)throw Error('protected_account');return {body:p,etag:undefined};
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
  await request(c,endpoint(c,id)+'/Policy','POST',{...before.body,IsDisabled:!desired.enabled,EnableAllFolders:false,EnabledFolders:[...desired.libraryIds],SimultaneousStreamLimit:desired.streams,EnableMediaPlayback:desired.enabled,EnableContentDeletion:false,EnableContentDownloading:false,EnableLiveTvManagement:false,EnableLiveTvAccess:false,EnableRemoteControlOfOtherUsers:false,EnableSharedDeviceControl:false,EnableAllChannels:false,EnabledChannels:[],EnablePublicSharing:false},fetcher);
 }
 const after=(await snapshot(c,id,fetcher)).body;
 const observed=c.provider==='silo'?{enabled:after.enabled,streams:after.max_streams,libraryIds:ids(after.library_ids)}:{enabled:after.IsDisabled===false,streams:after.SimultaneousStreamLimit,libraryIds:ids(after.EnabledFolders)};
 if(observed.enabled!==desired.enabled||observed.streams!==desired.streams||!equal(observed.libraryIds,desired.libraryIds)||(c.provider==='emby'&&(after.EnableAllFolders!==false||after.EnableMediaPlayback!==desired.enabled||after.EnableContentDeletion!==false||after.EnableContentDownloading!==false||after.EnableLiveTvAccess!==false||after.EnableRemoteControlOfOtherUsers!==false||after.EnableAllChannels!==false||ids(after.EnabledChannels).length!==0)))throw Error('policy_not_converged');
 return {enabled:desired.enabled,streams:desired.streams,libraryIds:[...observed.libraryIds]};
}
export async function applyJellyfinLibraryPolicy(c:Config,id:string,desired:DesiredPolicy,fetcher:typeof fetch=fetch){
 if(c.provider!=='jellyfin')throw Error('provider_not_supported');validatePolicy(desired);
 const before=await snapshot(c,id,fetcher);
 await request(c,endpoint(c,id)+'/Policy','POST',{...before.body,IsDisabled:!desired.enabled,EnableAllFolders:false,EnabledFolders:[...desired.libraryIds],EnableMediaPlayback:desired.enabled,EnableContentDeletion:false,EnableContentDownloading:false,EnableLiveTvManagement:false,EnableLiveTvAccess:false,EnableRemoteControlOfOtherUsers:false,EnableSharedDeviceControl:false,EnableAllChannels:false,EnabledChannels:[]},fetcher);
 const after=(await snapshot(c,id,fetcher)).body;
 if(after.IsDisabled!==!desired.enabled||after.EnableAllFolders!==false||after.EnableMediaPlayback!==desired.enabled||!equal(ids(after.EnabledFolders),desired.libraryIds)||after.EnableContentDeletion!==false||after.EnableContentDownloading!==false||after.EnableRemoteControlOfOtherUsers!==false)throw Error('policy_not_converged');
 return {enabled:desired.enabled,streams:desired.streams,libraryIds:[...desired.libraryIds],streamEnforcement:'watchdog' as const};
}
export async function createRestrictedJellyfinIdentity(c:Config,input:{username:string;password:string},fetcher:typeof fetch=fetch){
 if(c.provider!=='jellyfin'||!/^plixfen_[a-f0-9]{32}$/.test(input.username)||input.password.length<24)throw Error('invalid_provisioning_identity');
 // Jellyfin accepts the password in the creation request. No passwordless
 // creation is permitted. The undisclosed random password prevents access
 // until the restrictive policy has been read back and delivery is verified.
 const result=asRecord(await (await request(c,'/Users/New','POST',{Name:input.username,Password:input.password},fetcher)).json());
 const id=accountId(String(result.Id),'jellyfin');if(result.Name!==input.username||result.HasPassword!==true)throw Error('provider_identity_mismatch');
 await applyJellyfinLibraryPolicy({...c,expectedUsername:input.username},id,{enabled:false,streams:1,libraryIds:[]},fetcher);return id;
}
type Playback={id:string;userId:string;started:number;paused:boolean};
export function jellyfinPlayingSessions(raw:unknown,userId:string):Playback[]{
 if(!Array.isArray(raw)||raw.length>100000)throw Error('invalid_session_response');
 const rows:Playback[]=[];const seen=new Set<string>();
 for(const x of raw){const s=asRecord(x);if(typeof s.UserId!=='string'||s.UserId.toLowerCase()!==userId.toLowerCase()||!s.NowPlayingItem)continue;
 if(typeof s.Id!=='string'||!s.Id||s.Id.length>500||seen.has(s.Id))throw Error('invalid_session_response');
 const p=asRecord(s.PlayState);if(typeof p.IsPaused!=='boolean')throw Error('invalid_session_response');
 const started=Date.parse(String(s.LastPlaybackCheckIn??s.LastActivityDate??''));seen.add(s.Id);rows.push({id:s.Id,userId,paused:p.IsPaused,started:Number.isFinite(started)?started:0});}
 return rows;
}
export async function enforceJellyfinStreams(c:Config,id:string,limit:number,fetcher:typeof fetch=fetch){
 if(c.provider!=='jellyfin'||!Number.isSafeInteger(limit)||limit<0)throw Error('invalid_policy');await snapshot(c,id,fetcher);
 const read=async()=>jellyfinPlayingSessions(await (await request(c,'/Sessions','GET',undefined,fetcher)).json(),id);
 let sessions=await read();
 // Paused playback counts because it can resume. Preserve older sessions,
 // and re-read before each stop to avoid stopping a session that changed owner.
 for(let i=0;i<20&&sessions.length>limit;i++){
 const candidate=[...sessions].sort((a,b)=>b.started-a.started||b.id.localeCompare(a.id))[0]!;
 const fresh=await read();if(fresh.length<=limit){sessions=fresh;break;}
 if(!fresh.some(x=>x.id===candidate.id)){sessions=fresh;continue;}
 await request(c,'/Sessions/'+encodeURIComponent(candidate.id)+'/Playing/Stop','POST',undefined,fetcher);
 const after=await read();if(after.some(x=>x.id===candidate.id))throw Error('stream_stop_unverified');sessions=after;
 }
 if(sessions.length>limit)throw Error('stream_limit_not_converged');return {count:sessions.length,limit};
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

export async function verifyStagedEmbyAccount(c:Config,id:string,fetcher:typeof fetch=fetch){
 if(c.provider!=='emby'||!c.expectedUsername||!/^plixfen_[a-f0-9]{32}$/.test(c.expectedUsername))throw Error('invalid_provisioning_identity');
 const r=await request(c,endpoint(c,id),'GET',undefined,fetcher);const body=asRecord(await r.json()),policy=asRecord(body.Policy);
 if(body.Id!==id||body.Name!==c.expectedUsername||body.HasPassword!==true||body.HasConfiguredPassword!==true||body.EnableAutoLogin===true||policy.IsAdministrator!==false||policy.IsDisabled!==true||policy.EnableAllFolders!==false||ids(policy.EnabledFolders).length!==0||policy.EnableMediaPlayback!==false)throw Error('emby_account_not_restricted');
 return id;
}
