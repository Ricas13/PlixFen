import {baseUrl} from './media-discovery.ts';
// Live stream monitoring and control. Capabilities differ per provider and are never faked:
//  - Jellyfin / Emby: list sessions, pause, resume, stop, and show an on-screen message.
//  - Plex: list sessions and terminate with a reason shown to the viewer (the PMS API documents no
//    pause/resume or non-terminating message), so "message" ends the stream and the UI says so.
//  - Silo: no documented session API; not offered.
export type StreamProvider='jellyfin'|'emby'|'plex'|'silo';
export type StreamAction='pause'|'resume'|'stop'|'message';
export type StreamConfig={provider:StreamProvider;url:string;apiKey:string;allowedOrigins:readonly string[]};
export type Stream={id:string;user:string;title:string;device:string;client:string;state:'playing'|'paused'|'buffering';progress:number|null;transcoding:boolean};
export const streamCapabilities:Record<StreamProvider,readonly StreamAction[]>={jellyfin:['pause','resume','stop','message'],emby:['pause','resume','stop','message'],plex:['stop','message'],silo:[]};
export const messageEndsStream=(p:StreamProvider)=>p==='plex';
const MAX_MESSAGE=200;
const rec=(x:unknown):Record<string,unknown>=>{if(!x||typeof x!=='object'||Array.isArray(x))throw Error('invalid_session_response');return x as Record<string,unknown>;};
const str=(x:unknown,max=200)=>typeof x==='string'?x.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,max):'';
const safeId=(id:string)=>{if(!/^[A-Za-z0-9._:-]{1,200}$/.test(id))throw Error('invalid_session_id');return id;};
export function cleanMessage(text:string){const t=text.replace(/[\u0000-\u001f\u007f]/g,' ').trim();if(!t||t.length>MAX_MESSAGE)throw Error('invalid_message');return t;}
async function call(c:StreamConfig,path:string,method:'GET'|'POST',body:unknown,fetcher:typeof fetch){
 const url=baseUrl(c.url,c.allowedOrigins)+path;
 const headers=new Headers(c.provider==='plex'?{'X-Plex-Token':c.apiKey,'X-Plex-Client-Identifier':'plixfen-stream-control',Accept:'application/json'}:{'X-Emby-Token':c.apiKey,Accept:'application/json'});
 if(body!==undefined)headers.set('Content-Type','application/json');
 const r=await fetcher(url,{method,headers,body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('provider_request_failed');return r;
}
export function parseEmbyJellyfin(raw:unknown):Stream[]{
 if(!Array.isArray(raw)||raw.length>100000)throw Error('invalid_session_response');const out:Stream[]=[],seen=new Set<string>();
 for(const x of raw){const s=rec(x);if(!s.NowPlayingItem)continue;const item=rec(s.NowPlayingItem),ps=s.PlayState?rec(s.PlayState):{};
  const id=typeof s.Id==='string'?s.Id:'';if(!id||seen.has(id)||id.length>200)throw Error('invalid_session_response');seen.add(id);
  const ticks=Number(ps.PositionTicks),run=Number(item.RunTimeTicks);
  out.push({id,user:str(s.UserName,80)||'Unknown',title:str(item.SeriesName?item.SeriesName+' · '+str(item.Name):item.Name)||'Unknown',device:str(s.DeviceName,80),client:str(s.Client,80),state:ps.IsPaused===true?'paused':'playing',progress:Number.isFinite(ticks)&&Number.isFinite(run)&&run>0?Math.max(0,Math.min(100,Math.round(ticks/run*100))):null,transcoding:Boolean(s.TranscodingInfo)&&rec(s.TranscodingInfo).IsVideoDirect===false});}
 return out;
}
export function parsePlex(raw:unknown):Stream[]{
 const mc=rec(rec(raw).MediaContainer);const items=mc.Metadata===undefined?[]:mc.Metadata;if(!Array.isArray(items)||items.length>100000)throw Error('invalid_session_response');
 const out:Stream[]=[],seen=new Set<string>();
 for(const x of items){const m=rec(x);const sess=m.Session?rec(m.Session):null;const id=sess&&typeof sess.id==='string'?sess.id:'';if(!id||seen.has(id)||id.length>200)throw Error('invalid_session_response');seen.add(id);
  const player=m.Player?rec(m.Player):{},user=m.User?rec(m.User):{};const off=Number(m.viewOffset),dur=Number(m.duration);
  const st=player.state==='paused'?'paused':player.state==='buffering'?'buffering':'playing';
  const title=m.grandparentTitle?str(m.grandparentTitle)+' · '+str(m.title):str(m.title);
  out.push({id,user:str(user.title,80)||'Unknown',title:title||'Unknown',device:str(player.title,80),client:str(player.product,80),state:st,progress:Number.isFinite(off)&&Number.isFinite(dur)&&dur>0?Math.max(0,Math.min(100,Math.round(off/dur*100))):null,transcoding:Array.isArray(m.TranscodeSession)?m.TranscodeSession.length>0:Boolean(m.TranscodeSession)});}
 return out;
}
export async function listStreams(c:StreamConfig,fetcher:typeof fetch=fetch):Promise<Stream[]>{
 if(c.provider==='silo')throw Error('streams_not_supported');
 if(c.provider==='plex')return parsePlex(await (await call(c,'/status/sessions','GET',undefined,fetcher)).json());
 return parseEmbyJellyfin(await (await call(c,'/Sessions','GET',undefined,fetcher)).json());
}
export async function controlStream(c:StreamConfig,sessionId:string,action:StreamAction,text:string|undefined,fetcher:typeof fetch=fetch){
 if(!streamCapabilities[c.provider].includes(action))throw Error('action_not_supported');
 const id=safeId(sessionId);const message=action==='message'?cleanMessage(text??''):undefined;
 // Only act on a session that is currently playing on this server.
 const live=await listStreams(c,fetcher);if(!live.some(s=>s.id===id))throw Error('stream_not_found');
 if(c.provider==='plex'){
  const reason=action==='message'?message!:'Playback was stopped by an administrator.';
  await call(c,'/status/sessions/terminate?sessionId='+encodeURIComponent(id)+'&reason='+encodeURIComponent(reason),'POST',undefined,fetcher);
 }else if(action==='message'){
  await call(c,'/Sessions/'+encodeURIComponent(id)+'/Message','POST',{Header:'Notice',Text:message,TimeoutMs:10000},fetcher);
 }else{
  await call(c,'/Sessions/'+encodeURIComponent(id)+'/Playing/'+(action==='pause'?'Pause':action==='resume'?'Unpause':'Stop'),'POST',undefined,fetcher);
 }
 return {action,messageEndsStream:action==='message'&&messageEndsStream(c.provider)};
}
