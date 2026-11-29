import {auditUser} from './security-audit.ts';
import {pool} from './connection.ts';
import {token,digest,hashPassword,verifyPassword,validPassword} from '../domain/passwords.ts';
import {encryptCredential,decryptCredential} from '../domain/media-discovery.ts';
import {verifySecondFactorInTransaction} from './mfa.ts';
const key=()=>process.env.AUTH_ENCRYPTION_KEY??'';
const context=(id:string)=>'password-reset:'+id;
function resetOrigin(){try{const u=new URL(process.env.PUBLIC_ORIGIN??'');if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null;return u.origin;}catch{return null;}}
const emailValid=(v:string)=>v.length<=254&&/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(v);
export function resetAvailable(){return process.env.ENABLE_PASSWORD_RESET==='true'&&Boolean(resetOrigin())&&/^[a-f0-9]{64}$/i.test(key())&&Boolean(process.env.SMTP_HOST)&&emailValid(process.env.SMTP_FROM??'');}
export async function requestPasswordReset(input:string){
 if(!resetAvailable())return;const email=input.trim().toLowerCase();if(!emailValid(email))return;
 const c=await pool.connect();try{await c.query('BEGIN');
 const u=await c.query('SELECT id FROM users WHERE email=$1 AND password_hash IS NOT NULL FOR UPDATE',[email]);if(!u.rowCount){await c.query('COMMIT');return;}
 const id=u.rows[0].id;const prior=await c.query("SELECT 1 FROM password_reset_requests WHERE user_id=$1 AND requested_at>now()-interval '5 minutes'",[id]);if(prior.rowCount){await c.query('COMMIT');return;}
 const raw=token();await c.query("INSERT INTO password_reset_requests(user_id,token_hash,token_box,expires_at) VALUES($1,$2,$3,now()+interval '30 minutes') ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,token_box=excluded.token_box,expires_at=excluded.expires_at,requested_at=now(),sent_at=NULL,used_at=NULL,attempts=0,next_attempt_at=now()",[id,digest(raw),encryptCredential(raw,key(),context(id))]);
 await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
type Sender=(to:string,url:string)=>Promise<void>;
async function smtpSend(to:string,url:string){
 const {default:nodemailer}=await import('nodemailer');const port=Number(process.env.SMTP_PORT??587);
 if(![465,587].includes(port)||!process.env.SMTP_HOST||!process.env.SMTP_USER||!process.env.SMTP_PASSWORD||!emailValid(to))throw Error('smtp_not_configured');
 const transport=nodemailer.createTransport({host:process.env.SMTP_HOST,port,secure:port===465,requireTLS:true,auth:{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,disableFileAccess:true,disableUrlAccess:true});
 try{await transport.sendMail({from:process.env.SMTP_FROM,to,subject:'Reset your PlixFen password',text:'A password reset was requested for your PlixFen account. Use this link within 30 minutes:\n\n'+url+'\n\nIf you did not request this, ignore this email. Existing authenticator protection stays enabled.'});}finally{transport.close();}
}
export async function deliverPasswordResets(send:Sender=smtpSend){
 await pool.query("UPDATE password_reset_requests SET token_box=NULL WHERE token_box IS NOT NULL AND (expires_at<=now() OR used_at IS NOT NULL)");
 if(!resetAvailable())return;
 // The single operations worker owns its global advisory lock. A lease also
 // prevents concurrent sends if this function is invoked independently.
 const claim=await pool.query(`WITH due AS(SELECT user_id FROM password_reset_requests WHERE token_box IS NOT NULL AND sent_at IS NULL AND used_at IS NULL AND expires_at>now() AND next_attempt_at<=now() AND attempts<3 ORDER BY requested_at FOR UPDATE SKIP LOCKED LIMIT 5) UPDATE password_reset_requests r SET attempts=r.attempts+1,next_attempt_at=now()+interval '2 minutes' FROM due WHERE r.user_id=due.user_id RETURNING r.user_id,r.token_hash,r.token_box`);
 for(const r of claim.rows){try{const u=await pool.query('SELECT email FROM users WHERE id=$1',[r.user_id]);if(!u.rowCount)continue;const raw=decryptCredential(r.token_box,key(),context(r.user_id));await send(u.rows[0].email,resetOrigin()+'/reset-password?token='+raw);await pool.query('UPDATE password_reset_requests SET sent_at=now(),token_box=NULL WHERE user_id=$1 AND token_hash=$2',[r.user_id,r.token_hash]);}catch{console.warn('Password reset delivery needs retry');}}
}
async function invalidate(c:import('pg').PoolClient,id:string){await c.query('UPDATE password_reset_requests SET used_at=now(),token_box=NULL WHERE user_id=$1 AND used_at IS NULL',[id]);await c.query('DELETE FROM web_sessions WHERE user_id=$1',[id]);await c.query('DELETE FROM user_totp_setup WHERE user_id=$1',[id]);}
export async function redeemPasswordReset(raw:string,password:string){
 let resetUser='';
 if(!resetAvailable()||!(/^[a-f0-9]{64}$/.test(raw))||!validPassword(password))throw Error('invalid_reset');
 const c=await pool.connect();try{await c.query('BEGIN');const h=digest(raw);const initial=await c.query('SELECT user_id FROM password_reset_requests WHERE token_hash=$1',[h]);if(!initial.rowCount)throw Error('invalid_reset');const id=initial.rows[0].user_id;
 await c.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[id]);const r=await c.query('SELECT 1 FROM password_reset_requests WHERE user_id=$1 AND token_hash=$2 AND used_at IS NULL AND expires_at>now() FOR UPDATE',[id,h]);if(!r.rowCount)throw Error('invalid_reset');
 await c.query('UPDATE users SET password_hash=$2 WHERE id=$1',[id,await hashPassword(password)]);await invalidate(c,id);await c.query('COMMIT');
 resetUser=id;}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 await auditUser(resetUser,'password.reset');
}
export async function changePassword(id:string,current:string,password:string,otp:string){
 if(!validPassword(password))throw Error('invalid_reset');const c=await pool.connect();try{await c.query('BEGIN');
 const r=await c.query('SELECT password_hash FROM users WHERE id=$1 FOR UPDATE',[id]);if(!r.rowCount||!r.rows[0].password_hash||!await verifyPassword(current,r.rows[0].password_hash))throw Error('invalid_password');
 if(!await verifySecondFactorInTransaction(c,id,otp))throw Error('invalid_otp');await c.query('UPDATE users SET password_hash=$2 WHERE id=$1',[id,await hashPassword(password)]);await invalidate(c,id);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
