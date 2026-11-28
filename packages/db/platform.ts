import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {verifyPassword,token,digest} from '../domain/passwords.ts';
export async function platformOperatorBootstrap(){
 if(process.env.BOOTSTRAP_PLATFORM_OPERATOR!=='true')return;
 const email=process.env.BOOTSTRAP_EMAIL?.trim().toLowerCase(),password=process.env.BOOTSTRAP_PASSWORD;
 const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(183761445)');
 if(!(await c.query('SELECT 1 FROM platform_operators LIMIT 1')).rowCount){
 if(!email||!password)throw Error('platform_bootstrap_credentials_required');
 const r=await c.query("SELECT u.id,u.password_hash FROM users u WHERE u.email=$1 AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=u.id AND m.role='admin')",[email]);
 if(r.rowCount!==1||!r.rows[0].password_hash||!await verifyPassword(password,r.rows[0].password_hash))throw Error('platform_bootstrap_credentials_invalid');
 await c.query('INSERT INTO platform_operators(user_id) VALUES($1)',[r.rows[0].id]);
 }
 await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function createTenant(operator:string,name:string,emailInput:string){
 const email=emailInput.trim().toLowerCase();if(!name.trim()||name.length>120||email.length>254||!/^\S+@\S+\.\S+$/.test(email))throw Error('invalid_form');
 const c=await pool.connect();try{await c.query('BEGIN');const op=await c.query('SELECT 1 FROM platform_operators WHERE user_id=$1 FOR SHARE',[operator]);if(!op.rowCount)throw Error('forbidden');
 // A global lock prevents simultaneous onboarding of the same email before activation.
 await c.query('SELECT pg_advisory_xact_lock(183761446)');
 const existing=await c.query("SELECT 1 FROM users WHERE email=$1 UNION ALL SELECT 1 FROM account_invitations WHERE email=$1 AND used_at IS NULL AND expires_at>now()",[email]);if(existing.rowCount)throw Error('invalid_form');
 const org=randomUUID(),seller=randomUUID(),raw=token();
 await c.query('INSERT INTO organisations VALUES($1,$2)',[org,name]);await c.query("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);
 await c.query("INSERT INTO account_invitations(token_hash,organisation_id,seller_id,customer_id,email,role,created_by,expires_at) VALUES($1,$2,$3,NULL,$4,'admin',$5,now()+interval '24 hours')",[digest(raw),org,seller,email,operator]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'platform.tenant_created',$4)",[org,randomUUID(),operator,JSON.stringify({sellerId:seller})]);await c.query('COMMIT');return raw;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function platformOverview(operator:string){
 const permitted=await pool.query('SELECT 1 FROM platform_operators WHERE user_id=$1',[operator]);if(!permitted.rowCount)throw Error('forbidden');
 const r=await pool.query(`SELECT o.id,o.name,(SELECT count(*) FROM memberships m WHERE m.organisation_id=o.id AND m.role='admin') AS admins,(SELECT count(DISTINCT (s.seller_id,s.customer_id)) FROM commercial_subscriptions s WHERE s.organisation_id=o.id AND s.state='paid' AND s.period_start<=now() AND s.period_end>now()) AS customers FROM organisations o ORDER BY o.name`);
 return r.rows.map(x=>({id:String(x.id),name:String(x.name),admins:Number(x.admins),activeCustomers:Number(x.customers)}));
}
export async function snapshotPlatformUsage(){
 await pool.query(`INSERT INTO platform_usage_daily(organisation_id,day,active_paid_customers) SELECT o.id,(now() AT TIME ZONE 'UTC')::date,(SELECT count(DISTINCT (s.seller_id,s.customer_id)) FROM commercial_subscriptions s WHERE s.organisation_id=o.id AND s.state='paid' AND s.period_start<=now() AND s.period_end>now()) FROM organisations o ON CONFLICT(organisation_id,day) DO NOTHING`);
}
