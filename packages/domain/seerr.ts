import {baseUrl} from './media-discovery.ts';
type Config={url:string;apiKey:string;allowedOrigins:readonly string[]};
const normalized=(id:unknown)=>typeof id==='string'&&/^[a-fA-F0-9-]{32,36}$/.test(id)&&/^[a-fA-F0-9]{32}$/.test(id.replaceAll('-',''))?id.replaceAll('-','').toLowerCase():null;
async function get(c:Config,path:string,fetcher:typeof fetch=fetch){
 if(!c.apiKey||c.apiKey.length>300||/[\r\n]/.test(c.apiKey))throw Error('invalid_seerr_config');
 const response=await fetcher(baseUrl(c.url,c.allowedOrigins)+path,{headers:{'X-Api-Key':c.apiKey,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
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
