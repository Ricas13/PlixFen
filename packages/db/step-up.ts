import {pool} from './connection.ts';
import {hit,release} from './rate-limit.ts';
import {verifyPassword,hashPassword,token} from '../domain/passwords.ts';
import {verifySecondFactorInTransaction} from './mfa.ts';
import {auditUser} from './security-audit.ts';
import {stepUpFresh} from '../domain/step-up.ts';
const dummy=await hashPassword(token());
export async function isSteppedUp(tokenHash:string){const r=await pool.query('SELECT stepped_up_at FROM web_sessions WHERE token_hash=$1',[tokenHash]);return stepUpFresh(r.rows[0]?.stepped_up_at);}
export type StepUpResult='ok'|'wrong'|'locked';
// Checks the password (and authenticator or recovery code when the user has one) and, on success, stamps the session. Failures are throttled per user
// across all nodes, and recorded in the audit trail.
export async function confirmIdentity(userId:string,tokenHash:string,password:string,code:string):Promise<StepUpResult>{
 const key='stepup:'+userId;if(await hit(key,900)>5)return 'locked'; // counted before the password is checked, so simultaneous guesses cannot all slip under the limit
 const u=(await pool.query('SELECT password_hash FROM users WHERE id=$1',[userId])).rows[0];
 const okPw=await verifyPassword(password,u?.password_hash??dummy);
 let ok=Boolean(u?.password_hash)&&okPw;
 if(ok){const c=await pool.connect();try{await c.query('BEGIN');ok=await verifySecondFactorInTransaction(c,userId,code);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}}
 if(!ok){await auditUser(userId,'auth.step_up_failed').catch(()=>{});return 'wrong';}
 await release(key);
 await pool.query('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[tokenHash]);await auditUser(userId,'auth.step_up_ok').catch(()=>{});return 'ok';
}
