import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
export function baseUrl(raw:string,allowed:readonly string[]){
 let u:URL;try{u=new URL(raw);}catch{throw new Error('invalid_url');}
 if(!['https:','http:'].includes(u.protocol)||u.username||u.password||u.hash||u.search||u.pathname.split('/').some(p=>p==='..'))throw new Error('invalid_url');
 if(!allowed.includes(u.origin))throw new Error('origin_not_allowed');
 return u.origin+u.pathname.replace(/\/+$/,'');
}
function key(raw:string){if(!/^[a-f0-9]{64}$/i.test(raw))throw new Error('encryption_not_configured');return Buffer.from(raw,'hex');}
export function encryptCredential(secret:string,master:string,context:string){const iv=randomBytes(12);const c=createCipheriv('aes-256-gcm',key(master),iv);c.setAAD(Buffer.from(context));const data=Buffer.concat([c.update(secret,'utf8'),c.final()]);return [iv,c.getAuthTag(),data].map(b=>b.toString('base64url')).join('.');}
export function decryptCredential(box:string,master:string,context:string){const [iv,tag,data]=box.split('.').map(s=>Buffer.from(s,'base64url'));if(!iv||iv.length!==12||!tag||tag.length!==16||!data)throw new Error('invalid_secret');const d=createDecipheriv('aes-256-gcm',key(master),iv);d.setAAD(Buffer.from(context));d.setAuthTag(tag);return Buffer.concat([d.update(data),d.final()]).toString('utf8');}
async function json(url:string,apiKey:string,fetcher:typeof fetch,provider='jellyfin'){
 try{
 const r=await fetcher(url,{headers:provider==='silo'?{Authorization:'Bearer '+apiKey,Accept:'application/json'}:provider==='plex'?{'X-Plex-Token':apiKey,'X-Plex-Client-Identifier':'plixfen-server-discovery',Accept:'application/json'}:{'X-Emby-Token':apiKey,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok||!r.body)throw new Error('provider_unavailable');
 const reader=r.body.getReader();const chunks:Uint8Array[]=[];let bytes=0;
 try{while(true){const x=await reader.read();if(x.done)break;bytes+=x.value.byteLength;if(bytes>4*1024*1024)throw new Error('invalid_provider_response');chunks.push(x.value);}}finally{await reader.cancel().catch(()=>{});}
 return JSON.parse(Buffer.concat(chunks).toString()) as unknown;
 }catch{throw new Error('provider_unavailable');}
}
function record(x:unknown):Record<string,unknown>{if(!x||typeof x!=='object'||Array.isArray(x))throw new Error('invalid_provider_response');return x as Record<string,unknown>;}
function str(x:unknown,max:number){if(typeof x!=='string'||!x.trim()||x.length>max)throw new Error('invalid_provider_response');return x;}
export async function discoverMedia(provider:string,url:string,apiKey:string,allowed:readonly string[],fetcher:typeof fetch=fetch){
 if(!['jellyfin','emby','silo','plex'].includes(provider))throw new Error('provider_not_supported');
 const base=baseUrl(url,allowed);
 if(provider==='silo'){
  const identity=record(await json(base+'/api/v2/system/identity',apiKey,fetcher,provider));
  const capabilities=record(await json(base+'/api/v2/admin/users/capabilities',apiKey,fetcher,provider));
  if(capabilities.available!==true||capabilities.guarded_configuration!==true)throw new Error('invalid_provider_response');
  const response=record(await json(base+'/api/v2/user/libraries',apiKey,fetcher,provider));
  if(!Array.isArray(response.items)||response.items.length>10000)throw new Error('invalid_provider_response');
  const libraries=response.items.map(x=>{const r=record(x);return {id:str(r.id,500),name:str(r.name,500)};});
  if(new Set(libraries.map(l=>l.id)).size!==libraries.length)throw new Error('invalid_provider_response');
  return {base,id:str(identity.server_id,500),libraries,streamLimitVerified:false as const};
 }
 if(provider==='plex'){
  const identity=record(record(await json(base+'/identity',apiKey,fetcher,provider)).MediaContainer);
  const response=record(record(await json(base+'/library/sections',apiKey,fetcher,provider)).MediaContainer);
  const raw=response.Directory??[];if(!Array.isArray(raw)||raw.length>10000)throw new Error('invalid_provider_response');
  const libraries=raw.map(x=>{const r=record(x);return {id:str(String(r.key??''),500),name:str(r.title,500)};});
  if(new Set(libraries.map(l=>l.id)).size!==libraries.length)throw new Error('invalid_provider_response');
  return {base,id:str(identity.machineIdentifier,500),libraries,streamLimitVerified:false as const};
 }
 const system=record(await json(base+'/System/Info',apiKey,fetcher));
 const id=str(system.Id,500);
 const raw=await json(base+'/Library/VirtualFolders',apiKey,fetcher);
 if(!Array.isArray(raw)||raw.length>10000)throw new Error('invalid_provider_response');
 const libraries=raw.map(x=>{const r=record(x);return {id:str(r.ItemId,500),name:str(r.Name,500)};});
 if(new Set(libraries.map(l=>l.id)).size!==libraries.length)throw new Error('invalid_provider_response');
 return {base,id,libraries,streamLimitVerified:false as const};
}
