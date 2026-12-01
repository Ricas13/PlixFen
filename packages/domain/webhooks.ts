import {createHmac,createHash,randomBytes,timingSafeEqual} from 'node:crypto';
export const EVENTS={'payment.settled':'A payment was received','customer.created':'A customer account was created','payment.exception':'A payment needs checking'} as const;
export type EventType=keyof typeof EVENTS;
export const isEvent=(e:string):e is EventType=>Object.hasOwn(EVENTS,e);
export const MAX_ENDPOINTS=5,MAX_TOKENS=10,MAX_FAILURES=30;
const RETRY_MINUTES=[1,5,30,120,360,1440];
export const retryDelayMinutes=(attemptsSoFar:number)=>RETRY_MINUTES[attemptsSoFar-1]??null; // null = give up
// Only https to a public host name, on a normal web port, with no sign-in details in the address.
export function validateWebhookUrl(raw:string){
 let u:URL;try{u=new URL(String(raw).trim());}catch{throw Error('invalid_webhook_url');}
 if(u.protocol!=='https:'||u.username||u.password||u.hash||String(raw).length>300)throw Error('invalid_webhook_url');
 if(u.port&&!['443','8443'].includes(u.port))throw Error('invalid_webhook_url');
 if(/^[\d.]+$/.test(u.hostname)||u.hostname.includes(':')||!u.hostname.includes('.'))throw Error('invalid_webhook_url');
 return u.toString();
}
export const signPayload=(secret:string,timestamp:string,body:string)=>'sha256='+createHmac('sha256',secret).update(timestamp+'.'+body).digest('hex');
// For the receiver (documented): constant-time check plus a freshness window against replays.
export function verifySignature(secret:string,timestamp:string,body:string,signature:string,now=Date.now(),toleranceSeconds=300){
 if(!/^\d{10}$/.test(timestamp)||Math.abs(now/1000-Number(timestamp))>toleranceSeconds)return false;
 const want=Buffer.from(signPayload(secret,timestamp,body)),got=Buffer.from(String(signature));return want.length===got.length&&timingSafeEqual(want,got);
}
export const newSecret=()=>'whsec_'+randomBytes(24).toString('base64url');
export function newToken(){const raw='pfx_'+randomBytes(24).toString('base64url');return {raw,hash:hashToken(raw),prefix:raw.slice(0,8)};}
export const hashToken=(raw:string)=>createHash('sha256').update(raw).digest('hex');
export const looksLikeToken=(raw:string)=>/^pfx_[A-Za-z0-9_-]{32}$/.test(raw);
export function bearer(header:string|undefined){const m=/^Bearer ([^\s]{1,100})$/.exec(header??'');return m&&looksLikeToken(m[1]!)?m[1]!:null;}
