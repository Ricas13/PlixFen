import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {impersonationTargets,startImpersonation,endImpersonation,parentStillValid,type Who} from '../packages/db/impersonation.ts';
import {digest} from '../packages/domain/passwords.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);
const mkUser=async(email:string)=>{const id=R();await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,email]);return id;};
const sessionFor=async(org:string,seller:string,user:string)=>{const raw=randomBytes(32).toString('hex'),th=digest(raw);await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[th,'c'.repeat(64),org,seller,user]);return th;};
const created:string[]=[];
try{
 // Organisation A: admin (A.admin), a reseller with a customer, an admin-owned customer (A.cuser). Organisation B: its own admin and customer.
 const resSeller=R(),resUser=await mkUser('reseller@imp.test'),resCust=await mkUser('rescust@imp.test'),resCustAcct=R();created.push(resUser,resCust);
 await q("INSERT INTO sellers VALUES($1,$2,'reseller')",[A.org,resSeller]);await q("INSERT INTO reseller_profiles(organisation_id,seller_id,name) VALUES($1,$2,'Rita Reseller')",[A.org,resSeller]);
 await q("INSERT INTO reseller_agreements(organisation_id,seller_id,mode,status) VALUES($1,$2,'credits','active')",[A.org,resSeller]);
 await q("INSERT INTO memberships VALUES($1,$2,$3,'reseller')",[A.org,resSeller,resUser]);await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[A.org,resSeller,resCust]);
 await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[A.org,resSeller,resCustAcct,'rescust@imp.test','Rita Customer']);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[A.org,resSeller,resCustAcct,resCust]);
 const operator=await mkUser('operator@imp.test');created.push(operator);await q("INSERT INTO organisations VALUES($1,'Platform HQ')",[R()]).catch(()=>{});
 const opOrg=R(),opSeller=R();await q('INSERT INTO organisations VALUES($1,$2)',[opOrg,'Operator org']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[opOrg,opSeller]);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[opOrg,opSeller,operator]);await q('INSERT INTO platform_operators(user_id) VALUES($1)',[operator]);
 const who=async(org:string,seller:string,user:string,role:Who['role'],op=false):Promise<Who>=>({userId:user,role,organisationId:org,sellerId:seller,platformOperator:op,tokenHash:await sessionFor(org,seller,user)});
 const admin=await who(A.org,A.seller,A.admin,'admin'),reseller=await who(A.org,resSeller,resUser,'reseller'),customer=await who(A.org,A.seller,A.cuser,'customer'),adminB=await who(B.org,B.seller,B.admin,'admin'),op=await who(opOrg,opSeller,operator,'admin',true);
 const names=async(w:Who,q='')=>(await impersonationTargets(w,q)).map(p=>p.email).sort();
 // ---- who each role can see
 assert.deepEqual(await names(admin),[A.cuser+'@fx.test','reseller@imp.test'].sort(),"admin: own customers and own resellers, NOT the reseller's customers");
 assert.deepEqual(await names(reseller),['rescust@imp.test'],'reseller: own customers only');
 assert.deepEqual(await names(customer),[],'customers: nobody');assert.deepEqual(await impersonationTargets(admin,'',true),[],'no listing while already impersonating');
 for(const e of ['reseller@imp.test','rescust@imp.test',A.cuser+'@fx.test',B.cuser+'@fx.test',A.admin+'@fx.test'])assert.deepEqual(await names(op,e),[e],'operator can find '+e+' (any organisation, any role)');assert.deepEqual(await names(op,'operator@imp.test'),[],'not themselves');assert.deepEqual(await names(op,'platform-staff'),[]);
 assert.deepEqual(await names(adminB),[B.cuser+'@fx.test'],'another organisation sees only its own');
 assert.deepEqual(await names(op,'rescust'),['rescust@imp.test'],'search narrows');assert.deepEqual(await names(op,'%'),[],'a lone % is not a wildcard');
 // ---- starting: allowed paths create a short, tagged session and an audit entry in the TARGET's organisation
 const t={userId:A.cuser,organisationId:A.org,sellerId:A.seller};
 await assert.rejects(startImpersonation(admin,t,''),/reason_required/);await assert.rejects(startImpersonation(admin,t,'x'),/reason_required/);
 const s1=await startImpersonation(admin,t,'Helping with a login problem');
 const row=(await q('SELECT user_id,organisation_id,seller_id,impersonator_user_id,parent_token_hash,impersonation_reason,expires_at FROM web_sessions WHERE token_hash=$1',[digest(s1.raw)])).rows[0];
 assert.deepEqual([row.user_id,row.impersonator_user_id,row.parent_token_hash,row.impersonation_reason],[A.cuser,A.admin,admin.tokenHash,'Helping with a login problem']);const mins=(new Date(row.expires_at).getTime()-Date.now())/60000;assert.ok(mins>58&&mins<=60.1,'lasts at most 60 minutes');
 const audit=(await q("SELECT actor_id,metadata FROM audit_events WHERE organisation_id=$1 AND action='impersonation.started'",[A.org])).rows;assert.equal(audit.length,1);assert.equal(audit[0].actor_id,A.admin,'the real person is recorded as the actor');assert.equal(audit[0].metadata.targetUserId,A.cuser);
 // ---- not allowed
 const denied=async(w:Who,target:{userId:string;organisationId:string;sellerId:string},why:string)=>{await assert.rejects(startImpersonation(w,target,'testing the rules'),/forbidden/,why);};
 await denied(admin,{userId:resCust,organisationId:A.org,sellerId:resSeller},"admin cannot act as a reseller's customer");
 await denied(admin,{userId:B.cuser,organisationId:B.org,sellerId:B.seller},'admin cannot cross organisations');await denied(admin,{userId:A.admin,organisationId:A.org,sellerId:A.seller},'not as yourself');
 await denied(admin,{userId:operator,organisationId:opOrg,sellerId:opSeller},'never as platform staff');
 await denied(reseller,{userId:A.cuser,organisationId:A.org,sellerId:A.seller},"reseller cannot act as the administrator's customer");await denied(reseller,{userId:A.admin,organisationId:A.org,sellerId:A.seller},'never upwards');
 await denied(customer,{userId:resCust,organisationId:A.org,sellerId:resSeller},'customers cannot impersonate');await denied(adminB,t,'other organisation');
 await denied(op,{userId:operator,organisationId:opOrg,sellerId:opSeller},'operator not as self');
 await denied(admin,{userId:R(),organisationId:A.org,sellerId:A.seller},'unknown user');
 // a forged or stale starting session is refused
 await assert.rejects(startImpersonation({...admin,tokenHash:'f'.repeat(64)},t,'forged session'),/forbidden/);
 const rs=await startImpersonation(reseller,{userId:resCust,organisationId:A.org,sellerId:resSeller},'Checking their access');assert.equal(rs.role,'customer');
 const rsAdmin=await startImpersonation(admin,{userId:resUser,organisationId:A.org,sellerId:resSeller},'Fixing a reseller plan');assert.equal(rsAdmin.role,'reseller');
 const op1=await startImpersonation(op,{userId:A.admin,organisationId:A.org,sellerId:A.seller},'Platform support ticket 42');assert.equal(op1.role,'admin');
 assert.equal((await q("SELECT count(*)::int AS n FROM audit_events WHERE organisation_id=$1 AND action='impersonation.started' AND (metadata->>'byOperator')='true'",[A.org])).rows[0].n,1,"platform staff acting in a tenant is visible in that tenant's audit log");
 // ---- an impersonation session cannot start another (no nesting), even if the rule would allow it
 const nested:Who={userId:A.cuser,role:'customer',organisationId:A.org,sellerId:A.seller,platformOperator:false,tokenHash:digest(s1.raw)};await denied(nested,{userId:resCust,organisationId:A.org,sellerId:resSeller},'nested');
 const nestedOp:Who={...op,tokenHash:digest(op1.raw)};await assert.rejects(startImpersonation(nestedOp,t,'nesting attempt'),/forbidden/,'a session that is itself an impersonation cannot start another');
 // ---- ending: removes the session, audits, and names the session to go back to
 const end=await endImpersonation(digest(s1.raw));assert.equal(end?.parentTokenHash,admin.tokenHash);assert.equal((await q('SELECT count(*)::int AS n FROM web_sessions WHERE token_hash=$1',[digest(s1.raw)])).rows[0].n,0);
 assert.equal((await q("SELECT count(*)::int AS n FROM audit_events WHERE organisation_id=$1 AND action='impersonation.ended'",[A.org])).rows[0].n,1);assert.equal(await endImpersonation(digest(s1.raw)),null,'ending twice is harmless');
 assert.equal(await endImpersonation(admin.tokenHash),null,'an ordinary session is never ended through this path');assert.equal(await parentStillValid(admin.tokenHash,A.admin),true);assert.equal(await parentStillValid(admin.tokenHash,A.cuser),false,'only for the right person');
 // ---- if the real session ends, the impersonation ends with it
 await q('DELETE FROM web_sessions WHERE token_hash=$1',[reseller.tokenHash]);assert.equal((await q('SELECT count(*)::int AS n FROM web_sessions WHERE token_hash=$1',[digest(rs.raw)])).rows[0].n,0,'logging out of the real session also ends the impersonation');
 // ---- the constraint keeps the pair together
 await assert.rejects(q("UPDATE web_sessions SET parent_token_hash=NULL WHERE token_hash=$1",[digest(rsAdmin.raw)]),/impersonation_is_complete/);
 // ---- an erased account is never a target
 await q("UPDATE users SET email='erased-x@deleted.invalid' WHERE id=$1",[A.cuser]);await denied(admin,t,'erased account');assert.ok(!(await names(op)).some(e=>e.endsWith('@deleted.invalid')),'erased accounts are not listed');
 console.log('Impersonation: who can act as whom, tagging, audit, time limit, no nesting, ending and cascade verified');
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 await soft("DELETE FROM web_sessions WHERE impersonator_user_id IS NOT NULL AND organisation_id IN ($1,$2)",[A.org,B.org]);
 for(const t of ['customer_user_links','customer_accounts','reseller_agreements','reseller_profiles'])await soft('DELETE FROM '+t+' WHERE organisation_id=$1 AND seller_id<>$2',[A.org,A.seller]);
 await soft('DELETE FROM web_sessions WHERE organisation_id=$1',[A.org]);await soft('DELETE FROM memberships WHERE organisation_id=$1 AND seller_id<>$2',[A.org,A.seller]);await soft('DELETE FROM sellers WHERE organisation_id=$1 AND id<>$2',[A.org,A.seller]);
 await A.cleanup();await B.cleanup();
 await soft("DELETE FROM platform_operators WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@imp.test')");await soft("DELETE FROM memberships WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@imp.test')");
 await soft("DELETE FROM audit_events WHERE actor_id IN (SELECT id FROM users WHERE email LIKE '%@imp.test')");await soft("DELETE FROM users WHERE email LIKE '%@imp.test'");
 await pool.end();
}
