import {lookup as dnsLookup} from 'node:dns/promises';
import {pool,withSystem} from './connection.ts';
import {encryptCredential,decryptCredential} from '../domain/media-discovery.ts';
import {validateSmtp,transportOptions,formatFrom,smtpErrorCode,emailValid,type SmtpInput,type TransportConfig} from '../domain/smtp.ts';
import {hit} from './rate-limit.ts';
import type {Lookup} from '../domain/network.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const key=()=>process.env.AUTH_ENCRYPTION_KEY??'';
const context=(org:string,seller:string)=>'seller-smtp:'+org+':'+seller;
export const sellerEmailAvailable=()=>/^[a-f0-9]{64}$/i.test(key());
const allowPrivate=()=>process.env.SMTP_ALLOW_PRIVATE_HOSTS==='true';
const realLookup:Lookup=async h=>(await dnsLookup(h,{all:true})) as {address:string;family:number}[];
async function manager(a:Actor){const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId]);if(!m.rowCount)throw Error('forbidden');}
const audit=(org:string,actor:string|null,action:string,meta:Record<string,string>)=>pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,gen_random_uuid(),$2,$3,$4)",[org,actor,action,JSON.stringify(meta)]);
// What the page shows: never the password.
export async function getSellerSmtp(a:Actor){await manager(a);return (await pool.query('SELECT host,port,username,from_address,from_name,reply_to,enabled,verified_at,last_error,last_ok_at FROM seller_smtp WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId])).rows[0]??null;}
// Saving changes always un-verifies the server: it must pass a fresh test before it is used for customers. A blank password keeps the stored one.
export async function saveSellerSmtp(a:Actor,input:SmtpInput){
 await manager(a);if(!sellerEmailAvailable())throw Error('email_not_available');const v=validateSmtp(input);
 const existing=(await pool.query('SELECT credential_box,host,username FROM seller_smtp WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId])).rows[0];
 let box:string;if(input.password){box=encryptCredential(input.password,key(),context(a.organisationId,a.sellerId));}else if(existing){box=existing.credential_box;}else throw Error('invalid_smtp_credentials');
 await pool.query(`INSERT INTO seller_smtp(organisation_id,seller_id,host,port,username,credential_box,from_address,from_name,reply_to,enabled,verified_at,last_error,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,false,NULL,NULL,now()) ON CONFLICT(organisation_id,seller_id) DO UPDATE SET host=excluded.host,port=excluded.port,username=excluded.username,credential_box=excluded.credential_box,from_address=excluded.from_address,from_name=excluded.from_name,reply_to=excluded.reply_to,enabled=false,verified_at=NULL,last_error=NULL,updated_at=now()`,[a.organisationId,a.sellerId,v.host,v.port,v.username,box,v.fromAddress,v.fromName,v.replyTo??null]);
 await audit(a.organisationId,a.userId,'email.settings_saved',{host:v.host});
}
export async function removeSellerSmtp(a:Actor){await manager(a);await pool.query('DELETE FROM seller_smtp WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId]);await audit(a.organisationId,a.userId,'email.settings_removed',{});}
export async function setSellerSmtpEnabled(a:Actor,enabled:boolean){await manager(a);const r=await pool.query('UPDATE seller_smtp SET enabled=$3 WHERE organisation_id=$1 AND seller_id=$2 AND ($3=false OR verified_at IS NOT NULL) RETURNING 1',[a.organisationId,a.sellerId,enabled]);if(!r.rowCount)throw Error('verify_first');await audit(a.organisationId,a.userId,enabled?'email.enabled':'email.disabled',{});}
type Sender={sendMail(o:Record<string,unknown>):Promise<unknown>;close():void};
export type Mailer=(opts:Awaited<ReturnType<typeof transportOptions>>)=>Promise<Sender>|Sender;
const realMailer:Mailer=async o=>{const {default:nodemailer}=await import('nodemailer');return nodemailer.createTransport(o) as unknown as Sender;};
async function load(org:string,seller:string){
 const r=(await withSystem(()=>pool.query('SELECT * FROM seller_smtp WHERE organisation_id=$1 AND seller_id=$2',[org,seller]))).rows[0];if(!r)return null;
 const cfg:TransportConfig={host:r.host,port:r.port,username:r.username,password:decryptCredential(r.credential_box,key(),context(org,seller)),fromName:r.from_name,fromAddress:r.from_address,replyTo:r.reply_to??undefined};
 return {cfg,enabled:Boolean(r.enabled),verified:Boolean(r.verified_at)};
}
export type MailDeps={lookup?:Lookup;mailer?:Mailer;deadlineMs?:number;headers?:Record<string,string>};
// One deadline for the whole conversation: the seller chooses the server, and one that answers a byte at a time never trips an idle timeout.
async function deliver(cfg:TransportConfig,to:string,subject:string,text:string,deps:MailDeps){
 if(!emailValid(to))throw Error('invalid_recipient');
 const t=await (deps.mailer??realMailer)(await transportOptions(cfg,deps.lookup??realLookup,allowPrivate()));
 let timer:NodeJS.Timeout|undefined;const late=new Promise<never>((_,no)=>{timer=setTimeout(()=>no(Object.assign(Error('timeout'),{code:'ETIMEDOUT'})),deps.deadlineMs??20000);});
 try{await Promise.race([late,t.sendMail({from:formatFrom(cfg.fromName,cfg.fromAddress),to,subject:subject.replace(/[\r\n]+/g,' ').slice(0,200),text,...(cfg.replyTo?{replyTo:cfg.replyTo}:{}),...(deps.headers?{headers:deps.headers}:{})})]);}finally{clearTimeout(timer);t.close();}
}
// The test goes to the person pressing the button (their own sign-in email), at most 5 per hour, and decides whether the server may be used.
export async function testSellerSmtp(a:Actor,deps:{lookup?:Lookup;mailer?:Mailer}={}){
 await manager(a);if((await hit('smtp-test:'+a.organisationId+':'+a.sellerId,3600))>5)throw Error('rate_limited');
 const row=await load(a.organisationId,a.sellerId);if(!row)throw Error('not_configured');
 const to=(await pool.query('SELECT email FROM users WHERE id=$1',[a.userId])).rows[0]?.email as string;
 try{await deliver(row.cfg,to,'PlixFen email test','This is a test message from PlixFen. If you can read it, your email server settings work.',deps);}
 catch(e){const code=smtpErrorCode(e);await pool.query('UPDATE seller_smtp SET verified_at=NULL,enabled=false,last_error=$3 WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId,code]);await audit(a.organisationId,a.userId,'email.test_failed',{reason:code});return {ok:false as const,code};}
 await pool.query('UPDATE seller_smtp SET verified_at=now(),last_error=NULL,last_ok_at=now() WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId]);await audit(a.organisationId,a.userId,'email.test_ok',{});
 return {ok:true as const};
}
// Customer email for one seller: their own verified, enabled server when they have one; otherwise the platform's. A seller's server that fails is
// reported (never silently replaced by the platform sender, which would change who the customer sees as the sender).
export async function sellerHasOwnEmail(org:string,seller:string){return Boolean((await withSystem(()=>pool.query('SELECT 1 FROM seller_smtp WHERE organisation_id=$1 AND seller_id=$2 AND enabled AND verified_at IS NOT NULL',[org,seller]))).rowCount);}
export async function sendForSeller(org:string,seller:string,to:string,subject:string,text:string,platformSend:(to:string,subject:string,text:string)=>Promise<void>,deps:MailDeps={}){
 const row=sellerEmailAvailable()?await load(org,seller):null;
 if(!row||!row.enabled||!row.verified)return platformSend(to,subject,text);
 try{await deliver(row.cfg,to,subject,text,deps);await withSystem(()=>pool.query('UPDATE seller_smtp SET last_ok_at=now(),last_error=NULL WHERE organisation_id=$1 AND seller_id=$2',[org,seller]));}
 catch(e){await withSystem(()=>pool.query('UPDATE seller_smtp SET last_error=$3 WHERE organisation_id=$1 AND seller_id=$2',[org,seller,smtpErrorCode(e)]));throw e;}
}
export async function sendForSellerId(seller:string,to:string,subject:string,text:string,platformSend:(to:string,subject:string,text:string)=>Promise<void>,deps:MailDeps={}){
 const org=(await withSystem(()=>pool.query('SELECT organisation_id FROM sellers WHERE id=$1 LIMIT 1',[seller]))).rows[0]?.organisation_id as string|undefined;
 if(!org)return platformSend(to,subject,text);return sendForSeller(org,seller,to,subject,text,platformSend,deps);
}
