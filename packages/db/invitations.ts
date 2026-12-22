import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {hit,release} from './rate-limit.ts';
import {token,digest,validPassword,hashPassword,verifyPassword} from '../domain/passwords.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export async function issueInvite(actor:Actor,role:string,target:string,emailInput:string){
 if(!['customer','reseller','support'].includes(role))throw new Error('invalid_form');
 const c=await pool.connect();try{await c.query('BEGIN');
 const membership=await c.query("SELECT role FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[actor.organisationId,actor.sellerId,actor.userId]);if(!membership.rowCount||((role==='reseller'||role==='support')&&membership.rows[0].role!=='admin'))throw new Error('invalid_invite');
 let seller=actor.sellerId,customer:string|null=null,email=emailInput.trim().toLowerCase();
 if(role==='customer'){const r=await c.query('SELECT email FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[actor.organisationId,seller,target]);if(!r.rowCount)throw new Error('invalid_invite');customer=target;email=r.rows[0].email;}
 else if(role==='support'){if(!(await c.query("SELECT 1 FROM sellers WHERE organisation_id=$1 AND id=$2 AND kind='admin'",[actor.organisationId,seller])).rowCount)throw new Error('invalid_invite');}
 else{const r=await c.query("SELECT 1 FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE",[actor.organisationId,target]);if(!r.rowCount)throw new Error('invalid_invite');seller=target;}
 if(!/^\S+@\S+\.\S+$/.test(email)||email.length>254)throw new Error('invalid_invite');
 // The seller generates and hands over this link, so redeeming it does not prove the person owns the mailbox: the new identity stays unverified until the platform itself confirms the address.
 // An existing identity may be invited; redemption then requires its current password (see redeemInvite).
 if(role==='customer'&&(await c.query('SELECT 1 FROM customer_user_links WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[actor.organisationId,seller,customer])).rowCount)throw new Error('invalid_invite');
 const raw=token();
 await c.query('UPDATE account_invitations SET expires_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND email=$3 AND used_at IS NULL',[actor.organisationId,seller,email]);
 await c.query("INSERT INTO account_invitations(token_hash,organisation_id,seller_id,customer_id,email,role,created_by,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '24 hours')",[digest(raw),actor.organisationId,seller,customer,email,role,actor.userId]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'invitation.created',$4)",[actor.organisationId,randomUUID(),actor.userId,JSON.stringify({role,sellerId:seller,customerId:customer})]);await c.query('COMMIT');return raw;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function redeemInvite(raw:string,password:string){
 if(!/^[a-f0-9]{64}$/.test(raw)||!validPassword(password))throw new Error('invalid_invite');
 // Redeeming for someone who already has an account checks their password, and the seller holds (and can re-issue) the link. So attempts are counted per invited person, before the
 // password is looked at: neither a burst nor a fresh invitation gives extra guesses.
 const invited=(await pool.query('SELECT email FROM account_invitations WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now()',[digest(raw)])).rows[0]?.email;if(!invited)throw new Error('invalid_invite');
 const attempts='invite:'+digest(invited);if(await hit(attempts,3600)>5)throw new Error('too_many_attempts');
 const c=await pool.connect();try{await c.query('BEGIN');
 const r=await c.query('SELECT * FROM account_invitations WHERE token_hash=$1 AND used_at IS NULL AND expires_at>now() FOR UPDATE',[digest(raw)]);if(!r.rowCount)throw new Error('invalid_invite');
 const i=r.rows[0],uid=randomUUID();const h=await hashPassword(password);
 let userId=uid;const created=await c.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING RETURNING id',[uid,i.email,h]);
 if(!created.rowCount){
  // Universal identity: an existing account joins another storefront only by proving ownership with its current password.
  const existing=await c.query('SELECT id,password_hash FROM users WHERE email=$1 FOR UPDATE',[i.email]);
  if(!existing.rowCount||!existing.rows[0].password_hash||!await verifyPassword(password,existing.rows[0].password_hash))throw new Error('invalid_invite');
  userId=existing.rows[0].id;
  const dup=await c.query('SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3',[i.organisation_id,i.seller_id,userId]);if(dup.rowCount)throw new Error('invalid_invite');
 }
 await c.query('INSERT INTO memberships VALUES($1,$2,$3,$4)',[i.organisation_id,i.seller_id,userId,i.role]);
 if(i.role==='customer'){const linked=await c.query('INSERT INTO customer_user_links VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING customer_id',[i.organisation_id,i.seller_id,i.customer_id,userId]);if(!linked.rowCount)throw new Error('invalid_invite');}
 await c.query('UPDATE account_invitations SET used_at=now() WHERE token_hash=$1',[digest(raw)]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'invitation.redeemed',$4)",[i.organisation_id,randomUUID(),userId,JSON.stringify({role:i.role})]);
 await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 await release(attempts);
}
