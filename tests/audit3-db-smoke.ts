import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import pg from 'pg';
process.env.AUTH_ENCRYPTION_KEY??=randomBytes(32).toString('hex');
const conn=await import('../packages/db/connection.ts');const {pool,migrate}=conn;
const ident=await import('../packages/db/identity.ts');
const {hashPassword,verifyPassword,digest}=await import('../packages/domain/passwords.ts');
const {mkTenant}=await import('./support/tenant.ts');const {sections}=await import('./support/sections.ts');
// Third-pass audit regression tests. Each section is independent so one failure does not hide the rest.
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const S=sections();const A=await mkTenant(q);const mig=(f:string)=>readFileSync(new URL('../packages/db/migrations/'+f,import.meta.url),'utf8');
const hex=()=>randomBytes(32).toString('hex');
const mkUser=async(email:string,o:{verified?:'platform_mail'|'operator'|'none'|'untrusted';password?:string}={})=>{const id=R();await q('INSERT INTO users(id,email,password_hash,email_verified_at,email_verified_via) VALUES($1,$2,$3,$4,$5)',[id,email,await hashPassword(o.password??'Original-password-12345'),o.verified==='none'||!o.verified?null:new Date(),o.verified==='platform_mail'||o.verified==='operator'?o.verified:null]);return id;};
const token=async(uid:string)=>{const raw=hex();await q("INSERT INTO email_verifications(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 day')",[digest(raw),uid]);return raw;};
const pwOk=async(uid:string,p:string)=>verifyPassword(p,(await q('SELECT password_hash FROM users WHERE id=$1',[uid])).rows[0].password_hash);
const totp=async(uid:string)=>(await q('SELECT count(*)::int n FROM user_totp WHERE user_id=$1',[uid])).rows[0].n;
const newClient=()=>new pg.Client({host:process.env.PGHOST,user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE});
try{
 // ================= 1. one confirmation: every other outstanding link dies with it
 await S.run('1a two different links redeemed at once: exactly one wins, the other is refused',async()=>{
  const uid=await mkUser('conc-'+R().slice(0,8)+'@c3.test'),t1=await token(uid),t2=await token(uid),p1='First-winner-password-1',p2='Second-winner-password-2';
  const res=await Promise.allSettled([ident.verifyEmail(t1,p1),ident.verifyEmail(t2,p2)]);
  assert.equal(res.filter(r=>r.status==='fulfilled').length,1,'exactly one redemption succeeds ('+res.map(r=>r.status).join(',')+')');
  const winner=res[0]!.status==='fulfilled'?p1:p2,loser=winner===p1?p2:p1;assert.equal(await pwOk(uid,winner),true,'the password is the winner\'s');assert.equal(await pwOk(uid,loser),false);
  assert.equal((await q('SELECT count(*)::int n FROM email_verifications WHERE user_id=$1 AND used_at IS NULL',[uid])).rows[0].n,0,'no link is left outstanding');
 });
 await S.run('1b another outstanding link cannot reset the password or remove the authenticator afterwards',async()=>{
  const uid=await mkUser('seq-'+R().slice(0,8)+'@c3.test'),t1=await token(uid),t2=await token(uid);
  await ident.verifyEmail(t1,'Owner-chosen-password-1');
  await q('INSERT INTO user_totp(user_id,secret_box,last_counter) VALUES($1,$2,0)',[uid,'owner-secret']); // the owner then sets up their own authenticator
  await assert.rejects(ident.verifyEmail(t2,'Attacker-chosen-password-2'),/invalid_verification/);
  assert.equal(await pwOk(uid,'Owner-chosen-password-1'),true,'password untouched');assert.equal(await totp(uid),1,'authenticator untouched');
 });
 await S.run('1c an identity that is already verified cannot be "initially verified" again',async()=>{
  const uid=await mkUser('done-'+R().slice(0,8)+'@c3.test',{verified:'platform_mail',password:'Settled-password-12345'});await q('INSERT INTO user_totp(user_id,secret_box,last_counter) VALUES($1,$2,0)',[uid,'s']);
  const t=await token(uid);await assert.rejects(ident.verifyEmail(t,'Attacker-chosen-password-2'),/invalid_verification/);
  assert.equal(await pwOk(uid,'Settled-password-12345'),true);assert.equal(await totp(uid),1);
  assert.equal((await q('SELECT used_at FROM email_verifications WHERE token_hash=$1',[digest(t)])).rows[0].used_at!==null,true,'and the stray link is voided');
 });
 // ================= 2. historical verifications of unknown origin are not trusted
 await S.run('2a migration: unknown-origin verifications and outstanding links are withdrawn; operators are kept',async()=>{
  const sql=mig('071_verification_provenance.sql');
  const op=await mkUser('op-'+R().slice(0,8)+'@c3.test',{verified:'untrusted'}),consumed=await mkUser('used-'+R().slice(0,8)+'@c3.test',{verified:'untrusted'}),plain=await mkUser('plain-'+R().slice(0,8)+'@c3.test',{verified:'untrusted'}),mail=await mkUser('mail-'+R().slice(0,8)+'@c3.test',{verified:'platform_mail'}),pending=await mkUser('pend-'+R().slice(0,8)+'@c3.test');
  await q('INSERT INTO platform_operators(user_id) VALUES($1)',[op]);
  await q("INSERT INTO email_verifications(token_hash,user_id,expires_at,used_at) VALUES($1,$2,now()+interval '1 day',now())",[digest(hex()),consumed]); // this link may have gone through a seller's mail server
  const outstanding=await token(pending);
  await q(sql);
  const row=async(id:string)=>(await q('SELECT email_verified_at,email_verified_via FROM users WHERE id=$1',[id])).rows[0];
  assert.equal((await row(op)).email_verified_via,'operator','a platform operator is trusted');assert.notEqual((await row(op)).email_verified_at,null);
  assert.equal((await row(consumed)).email_verified_at,null,'a consumed link of unknown origin proves nothing');assert.equal((await row(plain)).email_verified_at,null,'neither does an old unexplained verification');
  assert.equal((await row(mail)).email_verified_via,'platform_mail','a verification already recorded as platform-confirmed is kept');
  assert.equal((await q('SELECT used_at FROM email_verifications WHERE token_hash=$1',[digest(outstanding)])).rows[0].used_at!==null,true,'an outstanding link (which may have been delivered by a seller) is voided');
  await assert.rejects(ident.verifyEmail(outstanding,'Whoever-holds-it-password-1'),/invalid_verification/);
 });
 await S.run('2b the bootstrap account named in the environment can be re-trusted, nothing else can',async()=>{
  const admin=await mkUser('boot-'+R().slice(0,8)+'@c3.test',{verified:'none'}),cust=await mkUser('cust-'+R().slice(0,8)+'@c3.test',{verified:'none'});
  await q("INSERT INTO memberships VALUES($1,$2,$3,'admin'),($1,$2,$4,'customer')",[A.org,A.seller,admin,cust]);
  const email=async(id:string)=>(await q('SELECT email FROM users WHERE id=$1',[id])).rows[0].email;
  assert.equal(await (ident as any).trustOperatorIdentity(await email(cust)),false,'a customer is never trusted this way');assert.equal((await q('SELECT email_verified_via FROM users WHERE id=$1',[cust])).rows[0].email_verified_via,null);
  assert.equal(await (ident as any).trustOperatorIdentity(await email(admin)),true);const u=(await q('SELECT email_verified_at,email_verified_via FROM users WHERE id=$1',[admin])).rows[0];assert.equal(u.email_verified_via,'operator');assert.notEqual(u.email_verified_at,null);
  assert.equal(await (ident as any).trustOperatorIdentity('nobody-'+R()+'@c3.test'),false);
 });
 // ================= 3. the live RLS probe survives a permission-denied table and still finds a leaky one after it
 const asRole=async(role:string,fn:(q:(s:string,a?:unknown[])=>Promise<any[]>)=>Promise<void>)=>{const c=newClient();await c.connect();try{await c.query('SET ROLE '+role);await fn(async(s,a=[])=>(await c.query(s,a)).rows);}finally{await c.end().catch(()=>{});}};
 const cleanup=async()=>{for(const t of ['zz_a_denied','zz_b_leaky','zz_c_boom'])await q('DROP TABLE IF EXISTS '+t);await q('DROP FUNCTION IF EXISTS zz_raise()');};
 await cleanup();
 await S.run('3a a table the role may not read does not hide a leaky table that comes after it',async()=>{
  await q('CREATE TABLE zz_a_denied(organisation_id uuid NOT NULL,id uuid)');await q('ALTER TABLE zz_a_denied ENABLE ROW LEVEL SECURITY');await q('CREATE POLICY t ON zz_a_denied AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org())'); // no GRANT: the probe is refused
  await q('CREATE TABLE zz_b_leaky(organisation_id uuid NOT NULL,id uuid)');await q('ALTER TABLE zz_b_leaky ENABLE ROW LEVEL SECURITY');await q('CREATE POLICY t ON zz_b_leaky AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org() OR true) WITH CHECK (organisation_id = app_org() OR true)');await q('GRANT SELECT ON zz_b_leaky TO plixfen_runtime');
  await q('INSERT INTO zz_b_leaky VALUES($1,$2)',[R(),R()]);
  try{let probs:string[]=[];await asRole('plixfen_runtime',async qq=>{probs=await (conn as any).tenantIsolationProblems(qq);});
   assert.ok(probs.some(p=>/zz_b_leaky/.test(p)&&/probe/i.test(p)),'the leaky table is caught by the live probe: '+JSON.stringify(probs));
   assert.ok(!probs.some(p=>/zz_a_denied/.test(p)&&/probe/i.test(p)),'a table the role cannot read is not a leak');
  }finally{await cleanup();}
 });
 await S.run('3b an unexpected probe error fails startup instead of being swallowed',async()=>{
  await q("CREATE FUNCTION zz_raise() RETURNS boolean LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'boom'; END $$");
  await q('CREATE TABLE zz_c_boom(organisation_id uuid NOT NULL,id uuid)');await q('ALTER TABLE zz_c_boom ENABLE ROW LEVEL SECURITY');await q('CREATE POLICY t ON zz_c_boom AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org() OR zz_raise()) WITH CHECK (organisation_id = app_org())');await q('GRANT SELECT ON zz_c_boom TO plixfen_runtime');await q('INSERT INTO zz_c_boom VALUES($1,$2)',[R(),R()]);
  try{await assert.rejects(asRole('plixfen_runtime',async qq=>{await (conn as any).tenantIsolationProblems(qq);}),/unexpected|probe/i);}finally{await cleanup();}
 });
 // ================= 4. the look-back's bound: idle transactions are cut off well inside it
 await S.run('4 database sessions cannot sit idle in a transaction for longer than 5 minutes',async()=>{
  const v=(await q('SHOW idle_in_transaction_session_timeout')).rows[0].idle_in_transaction_session_timeout;assert.equal(v,'5min');
 });
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001','42P01'].includes(e.code))throw e;}};
 await soft('DROP TABLE IF EXISTS zz_a_denied');await soft('DROP TABLE IF EXISTS zz_b_leaky');await soft('DROP TABLE IF EXISTS zz_c_boom');await soft('DROP FUNCTION IF EXISTS zz_raise()');
 for(const tb of ['audit_events','web_sessions'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[A.org]);
 await soft("DELETE FROM platform_operators WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@c3.test')");await A.cleanup();
 await soft("DELETE FROM memberships WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@c3.test')");await soft("DELETE FROM users WHERE email LIKE '%@c3.test'");await pool.end();
 S.finish();
}
