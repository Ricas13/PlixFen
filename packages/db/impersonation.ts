import {randomUUID} from 'node:crypto';
import {pool,withSystem} from './connection.ts';
import {token,digest} from '../domain/passwords.ts';
import {canImpersonate,SESSION_MINUTES,type Actor,type Role,type Target} from '../domain/impersonation.ts';
export type Who={userId:string;role:Role;organisationId:string;sellerId:string;platformOperator:boolean;tokenHash:string};
export type Person={userId:string;email:string;name:string;role:Role;organisationId:string;sellerId:string;org:string};
const ERASED='%@deleted.invalid';
// Facts about a target, read fresh from the database (never from the browser).
async function load(userId:string,org:string,seller:string):Promise<(Target&{email:string})|null>{
 const r=await withSystem(()=>pool.query("SELECT m.user_id,m.role,m.organisation_id,m.seller_id,s.kind,u.email,EXISTS(SELECT 1 FROM platform_operators p WHERE p.user_id=m.user_id) AS operator FROM memberships m JOIN sellers s ON (s.organisation_id,s.id)=(m.organisation_id,m.seller_id) JOIN users u ON u.id=m.user_id WHERE m.user_id=$1 AND m.organisation_id=$2 AND m.seller_id=$3",[userId,org,seller]));
 const x=r.rows[0];if(!x)return null;return {userId:x.user_id,role:x.role,organisationId:x.organisation_id,sellerId:x.seller_id,sellerKind:x.kind,isOperator:x.operator,erased:String(x.email).endsWith('@deleted.invalid'),email:x.email};
}
const asActor=(w:Who,impersonating:boolean):Actor=>({userId:w.userId,role:w.role,organisationId:w.organisationId,sellerId:w.sellerId,platformOperator:w.platformOperator,impersonating});
// People this person may act as, optionally filtered by a piece of an email address or name. Limited, and re-checked by the same rule used when starting.
export async function impersonationTargets(w:Who,query:string,impersonating=false,limit=40):Promise<Person[]>{
 if(impersonating||w.role==='support'||w.role==='customer'&&!w.platformOperator)return [];
 const like='%'+query.trim().replace(/[\\%_]/g,m=>'\\'+m).slice(0,60)+'%';
 const sql=`SELECT m.user_id,m.role,m.organisation_id,m.seller_id,u.email,o.name AS org,coalesce(c.display_name,rp.name,split_part(u.email,'@',1)) AS name FROM memberships m JOIN users u ON u.id=m.user_id JOIN organisations o ON o.id=m.organisation_id LEFT JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.user_id)=(m.organisation_id,m.seller_id,m.user_id) AND m.role='customer' LEFT JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(l.organisation_id,l.seller_id,l.customer_id) LEFT JOIN reseller_profiles rp ON (rp.organisation_id,rp.seller_id)=(m.organisation_id,m.seller_id) AND m.role='reseller'
  WHERE u.email NOT LIKE '${ERASED}' AND m.user_id<>$1 AND NOT EXISTS(SELECT 1 FROM platform_operators p WHERE p.user_id=m.user_id) AND (u.email ILIKE $2 OR coalesce(c.display_name,rp.name,'') ILIKE $2) AND ($3::boolean OR m.organisation_id=$4) ORDER BY o.name,m.role,u.email LIMIT 400`;
 const rows=(await withSystem(()=>pool.query(sql,[w.userId,like,w.platformOperator,w.organisationId]))).rows;
 const out:Person[]=[];for(const r of rows){const t:Target={userId:r.user_id,role:r.role,organisationId:r.organisation_id,sellerId:r.seller_id,sellerKind:r.role==='reseller'?'reseller':(r.seller_id===w.sellerId?'admin':'admin'),isOperator:false,erased:false};
  // sellerKind matters for the "reseller's customers" rule, so fetch it for rows from other sellers
  if(r.seller_id!==w.sellerId||w.platformOperator){const k=(await withSystem(()=>pool.query('SELECT kind FROM sellers WHERE organisation_id=$1 AND id=$2',[r.organisation_id,r.seller_id]))).rows[0]?.kind;if(k)t.sellerKind=k;}
  if(canImpersonate(asActor(w,false),t)){out.push({userId:r.user_id,email:r.email,name:r.name,role:r.role,organisationId:r.organisation_id,sellerId:r.seller_id,org:r.org});if(out.length>=limit)break;}}
 return out;
}
// Starts an impersonation session. Returns the new session's raw token and CSRF token; the caller swaps the browser cookie.
export async function startImpersonation(w:Who,target:{userId:string;organisationId:string;sellerId:string},reason:string,impersonating=false){
 const why=reason.replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim();if(why.length<3||why.length>200)throw Error('reason_required');
 const t=await load(target.userId,target.organisationId,target.sellerId);if(!t||!canImpersonate(asActor(w,impersonating),t))throw Error('forbidden');
 const raw=token(),csrf=token();
 // The rules above are the authority. The writes then run in the system context because they touch the TARGET's organisation (a platform operator acts across organisations), which a request scoped to the operator's own organisation could not write under row-level security.
 return withSystem(async()=>{const c=await pool.connect();try{await c.query('BEGIN');
  // The starting session must still be valid, belong to this person and not itself be an impersonation.
  const parent=await c.query('SELECT expires_at FROM web_sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>now() AND impersonator_user_id IS NULL FOR SHARE',[w.tokenHash,w.userId]);if(!parent.rowCount)throw Error('forbidden');
  await c.query("INSERT INTO web_sessions(token_hash,csrf_token,organisation_id,seller_id,user_id,expires_at,impersonator_user_id,parent_token_hash,impersonation_reason) VALUES($1,$2,$3,$4,$5,LEAST($10::timestamptz,now()+make_interval(mins=>$6)),$7,$8,$9)",[digest(raw),csrf,t.organisationId,t.sellerId,t.userId,SESSION_MINUTES,w.userId,w.tokenHash,why,parent.rows[0].expires_at]);
  // Written into the target's own organisation so their administrator can see it, even when the actor is platform staff.
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'impersonation.started',$4)",[t.organisationId,randomUUID(),w.userId,JSON.stringify({targetUserId:t.userId,targetRole:t.role,byOperator:w.platformOperator,reason:why})]);
  await c.query('COMMIT');return {raw,csrf,role:t.role,email:t.email};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}});
}
// Ends an impersonation session (by its own token) and says which session to go back to. Safe to call twice.
export async function endImpersonation(tokenHash:string,reason:'exit'|'expired'='exit'):Promise<{parentTokenHash:string}|null>{
 return withSystem(async()=>{const c=await pool.connect();try{await c.query('BEGIN');
  const r=await c.query('DELETE FROM web_sessions WHERE token_hash=$1 AND impersonator_user_id IS NOT NULL RETURNING parent_token_hash,impersonator_user_id,user_id,organisation_id,seller_id',[tokenHash]);
  const row=r.rows[0];if(!row){await c.query('ROLLBACK');return null;}
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'impersonation.ended',$4)",[row.organisation_id,randomUUID(),row.impersonator_user_id,JSON.stringify({targetUserId:row.user_id,how:reason})]);
  await c.query('COMMIT');return {parentTokenHash:row.parent_token_hash as string};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}});
}
// Whether the session we are about to return to is still a valid, ordinary (non-impersonation) session of this person.
export async function parentStillValid(parentTokenHash:string,userId:string){return Boolean((await withSystem(()=>pool.query('SELECT 1 FROM web_sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>now() AND impersonator_user_id IS NULL',[parentTokenHash,userId]))).rowCount);}
// Used by the session loader.
export async function impersonatorOf(userId:string){return (await withSystem(()=>pool.query('SELECT email FROM users WHERE id=$1',[userId]))).rows[0]?.email as string|undefined;}
