import {recordAcceptance} from './terms.ts';
import {randomUUID,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import {pool,withSystem} from './connection.ts';
import {hashPassword,verifyPassword,validPassword,token,digest} from '../domain/passwords.ts';
// One universal identity (users row) can hold memberships in many storefronts.
const secret=randomBytes(32);
export function issueFormToken(now=Date.now()){const t=String(now);return t+'.'+createHmac('sha256',secret).update(t).digest('hex');}
// A registration form must be older than minAge (bots submit instantly) and younger than maxAge.
export function checkFormToken(raw:string,now=Date.now(),minAgeMs=3000,maxAgeMs=3600000){
 const [t,mac]=raw.split('.');if(!t||!mac||!/^\d{10,16}$/.test(t)||!/^[a-f0-9]{64}$/.test(mac))return false;
 const good=createHmac('sha256',secret).update(t).digest('hex');if(!timingSafeEqual(Buffer.from(good),Buffer.from(mac)))return false;
 const age=now-Number(t);return age>=minAgeMs&&age<=maxAgeMs;
}
const emailOk=(e:string)=>e.length<=254&&/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(e);
export type RegisterResult='created'|'unavailable'|'invalid'|'terms_required';
// The caller always shows the same neutral message for 'created' and 'unavailable' so that an
// existing address cannot be discovered; existing identities join through authenticated joinStorefront.
export async function registerCustomer(sellerId:string,input:{name:string;email:string;password:string;acceptTerms?:boolean}):Promise<RegisterResult>{
 const name=input.name.trim(),email=input.email.trim().toLowerCase();
 if(!name||name.length>80||/[\u0000-\u001f<>]/.test(name)||!emailOk(email)||!validPassword(input.password))return 'invalid';
 const hash=await hashPassword(input.password);
 return withSystem(async()=>{const c=await pool.connect();try{await c.query('BEGIN');
  const s=await c.query("SELECT s.organisation_id,coalesce(r.enabled,false) AS enabled,coalesce(r.daily_cap,100) AS cap FROM sellers s LEFT JOIN storefront_registration r ON (r.organisation_id,r.seller_id)=(s.organisation_id,s.id) WHERE s.id=$1 FOR UPDATE OF s",[sellerId]);
  if(s.rowCount!==1||!s.rows[0].enabled){await c.query('ROLLBACK');return 'unavailable' as const;}
  const org=s.rows[0].organisation_id as string;
  // When the storefront has terms or a privacy policy, creating an account means agreeing to them (recorded below).
  const terms=(await c.query('SELECT 1 FROM seller_branding WHERE organisation_id=$1 AND seller_id=$2 AND (terms_url IS NOT NULL OR privacy_url IS NOT NULL)',[org,sellerId])).rowCount;if(terms&&!input.acceptTerms){await c.query('ROLLBACK');return 'terms_required' as const;}
  const recent=await c.query("SELECT count(*)::int AS n FROM registration_events WHERE organisation_id=$1 AND seller_id=$2 AND created_at>now()-interval '24 hours'",[org,sellerId]);
  if(recent.rows[0].n>=s.rows[0].cap){await c.query('ROLLBACK');return 'unavailable' as const;}
  const uid=randomUUID(),cid=randomUUID();
  const made=await c.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING id',[uid,email,hash]);
  if(!made.rowCount){await c.query('ROLLBACK');return 'unavailable' as const;}
  await c.query('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,sellerId,cid,email,name]);
  await c.query("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[org,sellerId,uid]);await c.query('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org,sellerId,cid,uid]);
  await c.query('INSERT INTO registration_events(organisation_id,seller_id,user_id) VALUES($1,$2,$3)',[org,sellerId,uid]);await recordAcceptance(c,org,sellerId,uid,'register');
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'customer.registered',$4)",[org,randomUUID(),uid,JSON.stringify({sellerId})]);
  await c.query('COMMIT');return 'created' as const;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}});
}
// Email verification: single-use, hashed, 24h tokens. Resends are limited to one per minute per account.
export async function issueEmailVerification(email:string):Promise<{raw:string;email:string}|null>{
 return withSystem(async()=>{
  const u=await pool.query('SELECT id,email,(email_verified_at IS NOT NULL AND email_verified_via IS NOT NULL) AS proven FROM users WHERE email=$1',[email.trim().toLowerCase()]);if(!u.rowCount||u.rows[0].proven)return null;
  const recent=await pool.query("SELECT 1 FROM email_verifications WHERE user_id=$1 AND created_at>now()-interval '1 minute'",[u.rows[0].id]);if(recent.rowCount)return null;
  const raw=token();await pool.query("INSERT INTO email_verifications(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '24 hours')",[digest(raw),u.rows[0].id]);return {raw,email:u.rows[0].email as string};
 });
}
// Confirming the mailbox is also how the owner takes the account over: whoever created it first may have chosen the password (or be signed in, or have enrolled their own
// authenticator), so the person who proves they own the mailbox must set a new password, and everything the earlier holder had is cleared.
// The user's row is locked first, so two links redeemed at the same moment are handled one after the other; the first one used voids EVERY outstanding link for the
// person (any of them could otherwise reset the password and remove an authenticator later), and an identity that is already verified is never "initially verified" again.
export async function verifyEmail(raw:string,newPassword:string){
 if(!/^[a-f0-9]{64}$/.test(raw))throw Error('invalid_verification');
 if(!validPassword(newPassword))throw Error('invalid_password');
 const hash=await hashPassword(newPassword);
 let refused=false;
 await withSystem(async()=>{const c=await pool.connect();try{await c.query('BEGIN');
  const first=await c.query('SELECT user_id FROM email_verifications WHERE token_hash=$1',[digest(raw)]);if(!first.rowCount)throw Error('invalid_verification');
  const uid=first.rows[0].user_id as string;
  const user=await c.query('SELECT (email_verified_at IS NOT NULL AND email_verified_via IS NOT NULL) AS proven FROM users WHERE id=$1 FOR UPDATE',[uid]);if(!user.rowCount)throw Error('invalid_verification');
  // Checked again now that this transaction holds the lock: a competing redemption may have used the link while this one waited.
  const link=await c.query('SELECT 1 FROM email_verifications WHERE token_hash=$1 AND user_id=$2 AND used_at IS NULL AND expires_at>now() FOR UPDATE',[digest(raw),uid]);if(!link.rowCount)throw Error('invalid_verification');
  await c.query('UPDATE email_verifications SET used_at=now() WHERE user_id=$1 AND used_at IS NULL',[uid]);
  if(user.rows[0].proven){refused=true;await c.query('COMMIT');return;} // already verified: the stray link is voided and changes nothing else
  await c.query("UPDATE users SET password_hash=$2,email_verified_at=now(),email_verified_via='platform_mail' WHERE id=$1",[uid,hash]);
  await c.query('DELETE FROM web_sessions WHERE user_id=$1',[uid]);
  for(const t of ['user_totp','user_totp_setup','user_recovery_codes','password_reset_requests'])await c.query('DELETE FROM '+t+' WHERE user_id=$1',[uid]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) SELECT m.organisation_id,gen_random_uuid(),$1,'identity.verified',$2 FROM memberships m WHERE m.user_id=$1 LIMIT 1",[uid,JSON.stringify({via:'platform_mail'})]);
  await c.query('COMMIT');}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}});
 if(refused)throw Error('invalid_verification');
}
// Explicit trust for the account an operator named in the deployment (BOOTSTRAP_EMAIL): only an existing administrator can be trusted this way, never a customer.
export async function trustOperatorIdentity(email:string):Promise<boolean>{
 return withSystem(async()=>{const r=await pool.query("UPDATE users u SET email_verified_at=coalesce(email_verified_at,now()),email_verified_via='operator' WHERE u.email=$1 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.role='admin') AND (u.email_verified_at IS NULL OR u.email_verified_via IS NULL) RETURNING u.id",[email.trim().toLowerCase()]);return Boolean(r.rowCount);});
}
export async function isEmailVerified(userId:string){const r=(await pool.query('SELECT email_verified_at,email_verified_via FROM users WHERE id=$1',[userId])).rows[0];return r?.email_verified_at!=null&&r?.email_verified_via!=null;}
export const verificationRequired=()=>process.env.REQUIRE_EMAIL_VERIFICATION==='true'&&Boolean(process.env.SMTP_HOST&&process.env.SMTP_FROM);
export async function joinStorefront(userId:string,sellerId:string,acceptTerms=false){
 return withSystem(async()=>{const c=await pool.connect();try{await c.query('BEGIN');
  const u=await c.query('SELECT email,(email_verified_at IS NOT NULL AND email_verified_via IS NOT NULL) AS proven FROM users WHERE id=$1',[userId]);if(!u.rowCount)throw Error('forbidden');
  const s=await c.query("SELECT s.organisation_id,coalesce(r.enabled,false) AS enabled,coalesce(r.daily_cap,100) AS cap FROM sellers s LEFT JOIN storefront_registration r ON (r.organisation_id,r.seller_id)=(s.organisation_id,s.id) WHERE s.id=$1 FOR UPDATE OF s",[sellerId]);
  if(s.rowCount!==1||!s.rows[0].enabled)throw Error('registration_unavailable');const org=s.rows[0].organisation_id as string;
  const existing=await c.query('SELECT role FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3',[org,sellerId,userId]);if(existing.rowCount){await c.query('COMMIT');return {joined:false};}
  if((await c.query('SELECT 1 FROM seller_branding WHERE organisation_id=$1 AND seller_id=$2 AND (terms_url IS NOT NULL OR privacy_url IS NOT NULL)',[org,sellerId])).rowCount&&!acceptTerms)throw Error('terms_required');
  const recent=await c.query("SELECT count(*)::int AS n FROM registration_events WHERE organisation_id=$1 AND seller_id=$2 AND created_at>now()-interval '24 hours'",[org,sellerId]);if(recent.rows[0].n>=s.rows[0].cap)throw Error('registration_unavailable');
  const cid=randomUUID();
  const made=await c.query('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organisation_id,seller_id,email) DO NOTHING RETURNING id',[org,sellerId,cid,u.rows[0].email,u.rows[0].email.split('@')[0]]);
  // A customer record that already existed (imported or created by the seller) may hold a plan. Only someone who has proved they own that mailbox may take it over; otherwise they use the activation link the seller gives them.
  if(!made.rowCount&&!u.rows[0].proven)throw Error('verification_required');
  const acct=await c.query('SELECT id FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND email=$3',[org,sellerId,u.rows[0].email]);
  const link=await c.query('SELECT 1 FROM customer_user_links WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[org,sellerId,acct.rows[0].id]);if(link.rowCount)throw Error('registration_unavailable');
  await c.query("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[org,sellerId,userId]);await c.query('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org,sellerId,acct.rows[0].id,userId]);
  await c.query('INSERT INTO registration_events(organisation_id,seller_id,user_id) VALUES($1,$2,$3)',[org,sellerId,userId]);await recordAcceptance(c,org,sellerId,userId,'join');
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'customer.joined_storefront',$4)",[org,randomUUID(),userId,JSON.stringify({sellerId})]);
  await c.query('COMMIT');return {joined:true};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}});
}
export async function setRegistration(a:{organisationId:string;sellerId:string;userId:string},enabled:boolean,cap:number){
 if(!Number.isInteger(cap)||cap<1||cap>10000)throw Error('invalid_form');
 const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId]);if(!m.rowCount)throw Error('forbidden');
 await pool.query('INSERT INTO storefront_registration(organisation_id,seller_id,enabled,daily_cap) VALUES($1,$2,$3,$4) ON CONFLICT(organisation_id,seller_id) DO UPDATE SET enabled=excluded.enabled,daily_cap=excluded.daily_cap,updated_at=now()',[a.organisationId,a.sellerId,enabled,cap]);
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'storefront.registration_set',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({sellerId:a.sellerId,enabled,cap})]);
}
export async function registrationSettings(organisationId:string,sellerId:string){const r=await pool.query('SELECT enabled,daily_cap FROM storefront_registration WHERE organisation_id=$1 AND seller_id=$2',[organisationId,sellerId]);return {enabled:Boolean(r.rows[0]?.enabled),cap:Number(r.rows[0]?.daily_cap??100)};}
export async function registrationOpen(sellerId:string){return withSystem(async()=>Boolean((await pool.query('SELECT 1 FROM storefront_registration WHERE seller_id=$1 AND enabled',[sellerId])).rowCount));}
// Memberships of the authenticated identity, across storefronts (system context, strictly filtered by user id).
export async function membershipsOf(userId:string){
 return withSystem(async()=>(await pool.query("SELECT m.organisation_id,m.seller_id,m.role,o.name,coalesce(b.display_name,rp.name,o.name) AS label FROM memberships m JOIN organisations o ON o.id=m.organisation_id LEFT JOIN seller_branding b ON (b.organisation_id,b.seller_id)=(m.organisation_id,m.seller_id) LEFT JOIN reseller_profiles rp ON (rp.organisation_id,rp.seller_id)=(m.organisation_id,m.seller_id) WHERE m.user_id=$1 ORDER BY m.role,o.name",[userId])).rows as {organisation_id:string;seller_id:string;role:string;name:string;label:string}[]);
}
export async function switchMembership(userId:string,tokenHash:string,organisationId:string,sellerId:string){
 return withSystem(async()=>{const r=await pool.query('UPDATE web_sessions w SET organisation_id=$3,seller_id=$4 WHERE w.token_hash=$1 AND w.user_id=$2 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=$2 AND m.organisation_id=$3 AND m.seller_id=$4)',[tokenHash,userId,organisationId,sellerId]);if(!r.rowCount)throw Error('forbidden');});
}
export {verifyPassword};
