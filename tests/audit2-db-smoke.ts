import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import pg from 'pg';
process.env.AUTH_ENCRYPTION_KEY??=randomBytes(32).toString('hex');
const conn=await import('../packages/db/connection.ts');const {pool,migrate}=conn;
const ident=await import('../packages/db/identity.ts');
const {hashPassword,verifyPassword}=await import('../packages/domain/passwords.ts');
const {assignUnmatched}=await import('../packages/db/payment-exceptions.ts');
const {noteException}=await import('../packages/db/payment-exception-log.ts');
const dev=await import('../packages/db/developer.ts');
const ro=await import('../packages/db/request-origin.ts');
const {mkTenant}=await import('./support/tenant.ts');
const {sections}=await import('./support/sections.ts');
// Second-pass audit regression tests. Each section is independent so one failure does not hide the rest.
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const S=sections();const A=await mkTenant(q),B=await mkTenant(q);const mig=(f:string)=>readFileSync(new URL('../packages/db/migrations/'+f,import.meta.url),'utf8');
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
const newClient=()=>new pg.Client({host:process.env.PGHOST,user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE});
try{
 // ================= 1. identity links always use the platform's own address, never a seller's domain
 await S.run('1 identity links use the canonical platform origin',async()=>{
  process.env.PUBLIC_ORIGIN='https://platform.example.test';
  const out=ro.originStore.run({origin:'https://shop.seller-owned.test',sellerId:R(),organisationId:R()},()=>(ro as any).platformLink('/verify-email?token=abc'));
  assert.equal(out,'https://platform.example.test/verify-email?token=abc');
  const saved=process.env.PUBLIC_ORIGIN;delete process.env.PUBLIC_ORIGIN;
  try{assert.throws(()=>ro.originStore.run({origin:'https://shop.seller-owned.test',sellerId:R(),organisationId:R()},()=>(ro as any).platformLink('/verify-email?token=abc')),/platform_origin_required/,'refuses rather than falling back to a seller domain');}finally{process.env.PUBLIC_ORIGIN=saved;}
  const src=readFileSync(new URL('../apps/web/admin.ts',import.meta.url),'utf8');
  for(const p of ['/verify-email','/reset-password','/activate'])assert.ok(!new RegExp('returnOrigin\\(\\)\\s*\\+\\s*[\'"]'+p).test(src),'no secret link built from the request origin: '+p);
 });
 // ================= 2. verification provenance, safe migration, and no account pre-hijacking
 await S.run('2a migration: verifications without recorded provenance are withdrawn',async()=>{
  const sql=mig('071_verification_provenance.sql');
  const mk=async(email:string,verified:boolean)=>{const id=R();await q('INSERT INTO users(id,email,password_hash,email_verified_at) VALUES($1,$2,$3,$4)',[id,email,'x',verified?new Date():null]);return id;};
  const viaInvite=await mk('inv-'+R().slice(0,8)+'@m.test',true),viaMail=await mk('mail-'+R().slice(0,8)+'@m.test',true),legacy=await mk('leg-'+R().slice(0,8)+'@m.test',true);
  await q("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'invitation.redeemed','{}')",[A.org,R(),viaInvite]);
  await q('INSERT INTO email_verifications(token_hash,user_id,expires_at,used_at) VALUES($1,$2,now()+interval \'1 day\',now())',[R().replaceAll('-','')+R().replaceAll('-',''),viaMail]);
  await q('UPDATE users SET email_verified_via=NULL WHERE id=ANY($1)',[[viaInvite,viaMail,legacy]]);
  await q(sql);await q(sql); // safe to run twice
  const row=async(id:string)=>(await q('SELECT email_verified_at,email_verified_via FROM users WHERE id=$1',[id])).rows[0];
  assert.equal((await row(viaInvite)).email_verified_at,null,'a verification that only came from a seller-issued link is revoked');
  assert.equal((await row(viaMail)).email_verified_at,null,'a consumed link of unknown origin (it may have gone through a seller\'s mail server) is not trusted');assert.equal((await row(legacy)).email_verified_at,null,'old unexplained verifications are withdrawn too');
 });
 await S.run('2b confirming the mailbox takes control away from whoever set the password first',async()=>{
  const victim='victim-'+R().slice(0,8)+'@pre.test',attackerPw='Attacker-chosen-password-1',ownerPw='Mailbox-owner-new-password-2',uid=R();
  await q('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',[uid,victim,await hashPassword(attackerPw)]); // created unverified by the attacker
  await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[A.org,A.seller,uid]);
  await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '12 hours')",[R().replaceAll('-','')+R().replaceAll('-',''),'c'.repeat(64),A.org,A.seller,uid]); // the attacker is signed in
  await q('INSERT INTO user_totp(user_id,secret_box,last_counter) VALUES($1,$2,0)',[uid,'x']);await q('INSERT INTO user_recovery_codes(user_id,code_hash) VALUES($1,$2)',[uid,'h']); // the attacker enrolled their own authenticator
  const v=await ident.issueEmailVerification(victim);assert.ok(v);
  await assert.rejects((ident as any).verifyEmail(v!.raw,'short'),/invalid/i,'the new password must be acceptable');
  await (ident as any).verifyEmail(v!.raw,ownerPw);
  const u=(await q('SELECT password_hash,email_verified_at,email_verified_via FROM users WHERE id=$1',[uid])).rows[0];
  assert.equal(await verifyPassword(attackerPw,u.password_hash),false,'the attacker\'s password no longer works');assert.equal(await verifyPassword(ownerPw,u.password_hash),true);
  assert.equal(u.email_verified_via,'platform_mail');assert.equal((await q('SELECT count(*)::int n FROM web_sessions WHERE user_id=$1',[uid])).rows[0].n,0,'the attacker\'s sessions are gone');
  assert.equal((await q('SELECT count(*)::int n FROM user_totp WHERE user_id=$1',[uid])).rows[0].n+(await q('SELECT count(*)::int n FROM user_recovery_codes WHERE user_id=$1',[uid])).rows[0].n,0,'and so is any authenticator they enrolled');
  assert.equal(await ident.isEmailVerified(uid),true);
 });
 await S.run('2c a verification without provenance does not count as proof of ownership',async()=>{
  await q('INSERT INTO storefront_registration(organisation_id,seller_id,enabled,daily_cap) VALUES($1,$2,true,100) ON CONFLICT DO NOTHING',[B.org,B.seller]);
  const email='claim-'+R().slice(0,8)+'@pre.test';await B.extraCustomer(email,'Existing');const uid=R();
  await q('INSERT INTO users(id,email,password_hash,email_verified_at,email_verified_via) VALUES($1,$2,$3,now(),NULL)',[uid,email,'x']);
  await assert.rejects(ident.joinStorefront(uid,B.seller,true),/verification_required/);
  await q("UPDATE users SET email_verified_via='platform_mail' WHERE id=$1",[uid]);assert.equal((await ident.joinStorefront(uid,B.seller,true)).joined,true);
 });
 // ================= 3. a payment repair is one atomic step
 await S.run('3 repair: grant, ledger and resolution commit together or not at all',async()=>{
  const merchant=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[A.org,A.seller,merchant,'acct_'+R().replaceAll('-','').slice(0,14)]);
  const ex=R();await q("INSERT INTO payment_exceptions(organisation_id,seller_id,id,merchant_id,provider,external_payment_id,kind,amount_minor,currency,detail) VALUES($1,$2,$3,$4,'stripe','pi_atomic','unmatched',600,'GBP','')",[A.org,A.seller,ex,merchant]);
  const f={customerId:A.customer,versionId:A.version,serverId:A.server,days:'30'};
  const grants=async()=>(await q("SELECT count(*)::int n FROM manual_grants WHERE organisation_id=$1 AND kind='payment'",[A.org])).rows[0].n;
  // simulate a failure at the very last step (the resolution is written)
  await q("CREATE OR REPLACE FUNCTION zz_crash() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.subscription_id IS NOT NULL THEN RAISE EXCEPTION 'simulated crash'; END IF; RETURN NEW; END $$");
  await q('CREATE TRIGGER zz_crash BEFORE UPDATE ON payment_exceptions FOR EACH ROW EXECUTE FUNCTION zz_crash()');
  try{await assert.rejects(assignUnmatched(A.actor,ex,f),/simulated crash/);}finally{await q('DROP TRIGGER zz_crash ON payment_exceptions');}
  assert.equal((await q('SELECT state FROM payment_exceptions WHERE id=$1',[ex])).rows[0].state,'open','the payment is not stranded');assert.equal(await grants(),0,'and nothing was credited');
  assert.equal((await q('SELECT resolution FROM payment_exceptions WHERE id=$1',[ex])).rows[0].resolution,null);
  await assignUnmatched(A.actor,ex,f);assert.equal(await grants(),1,'the retry works, once');
  const src=(await q('SELECT source_exception_id FROM manual_grants WHERE organisation_id=$1 AND kind=$2',[A.org,'payment'])).rows[0].source_exception_id;assert.equal(src,ex,'the grant points back at its payment');
  const dup=q("INSERT INTO manual_grants(organisation_id,seller_id,id,customer_id,subscription_id,kind,method,days,starts_at,ends_at,amount_minor,currency,note,recorded_by,source_exception_id) SELECT organisation_id,seller_id,gen_random_uuid(),customer_id,subscription_id,kind,method,days,starts_at,ends_at,amount_minor,currency,note,recorded_by,source_exception_id FROM manual_grants WHERE source_exception_id=$1",[ex]);
  await assert.rejects(dup,(e:any)=>e.code==='23505','the database refuses a second grant for the same payment');
 });
 // ================= 5. several different problems on one payment are all kept
 await S.run('5 distinct exception codes: later problems on the same payment are not discarded',async()=>{
  const merchant=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[B.org,B.seller,merchant,'acct_'+R().replaceAll('-','').slice(0,14)]);
  const c=await pool.connect();try{await c.query('BEGIN');
   for(const code of ['credit_overdrawn','reseller_credit_not_charged','operation_not_applied'])await noteException(c,[B.org,B.seller],merchant,'stripe',{paymentId:'pi_codes',kind:'needs_review',code,amount:600,currency:'GBP',detail:'problem '+code} as any);
   await noteException(c,[B.org,B.seller],merchant,'stripe',{paymentId:'pi_codes',kind:'needs_review',code:'credit_overdrawn',amount:600,currency:'GBP',detail:'same again'} as any);
   await c.query('COMMIT');}finally{c.release();}
  const rows=(await q("SELECT code FROM payment_exceptions WHERE organisation_id=$1 AND external_payment_id='pi_codes' ORDER BY code",[B.org])).rows.map(r=>r.code);
  assert.deepEqual(rows,['credit_overdrawn','operation_not_applied','reseller_credit_not_charged'],'three different problems kept; repeating one is still de-duplicated');
 });
 // ================= 6. outbound webhook events: keyset paging, late commits, interrupted scans
 const legacy=!(await q("SELECT to_regclass('public.webhook_cursors') AS t")).rows[0].t; // true when run against the code before the fix
 const endpoint=async(at='2 hours')=>{const id=R();await q("INSERT INTO webhook_endpoints(organisation_id,seller_id,id,url,secret_box,events,created_by) VALUES($1,$2,$3,'https://hooks.example.com/x','x',ARRAY['customer.created'],$4)",[A.org,A.seller,id,A.admin]);
  if(legacy)await q("UPDATE webhook_endpoints SET cursor_at=now()-$3::interval WHERE organisation_id=$1 AND id=$2",[A.org,id,at]);
  else await q("INSERT INTO webhook_cursors(organisation_id,seller_id,endpoint_id,event_type,at,after_id,floor_at) VALUES($1,$2,$3,'customer.created',now()-$4::interval,'00000000-0000-0000-0000-000000000000',now()-$4::interval)",[A.org,A.seller,id,at]);return id;};
 const scan=(pageSize=100)=>legacy?(dev as any).scanWebhookEvents(30000,50):(dev as any).scanWebhookEvents({pageSize});
 const expectedFor=async(ep:string)=>legacy?(await q("SELECT count(*)::int n FROM customer_accounts c,webhook_endpoints e WHERE c.organisation_id=$1 AND c.seller_id=$2 AND e.id=$3 AND c.created_at>e.cursor_at AND c.email NOT LIKE '%@deleted.invalid'",[A.org,A.seller,ep])).rows[0].n:(await q("SELECT count(*)::int n FROM customer_accounts c,webhook_cursors k WHERE c.organisation_id=$1 AND c.seller_id=$2 AND k.endpoint_id=$3 AND (c.created_at,c.id)>(k.at,k.after_id) AND c.email NOT LIKE '%@deleted.invalid'",[A.org,A.seller,ep])).rows[0].n;
 const queued=async(ep:string)=>(await q("SELECT count(*)::int n FROM webhook_deliveries WHERE endpoint_id=$1 AND event_type='customer.created'",[ep])).rows[0].n;
 const bulk=async(n:number,tag:string,when:string)=>{await q("INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name,created_at) SELECT $1,$2,gen_random_uuid(),$3||g||'@c.test','B '||g,$4::timestamptz FROM generate_series(1,$5) g",[A.org,A.seller,tag,when,n]);};
 await S.run('6a identical timestamps across page boundaries: every event once',async()=>{
  const ts=new Date(Date.now()-3600_000).toISOString(),ep=await endpoint('2 hours');await bulk(450,'same-ts-',ts);const want=await expectedFor(ep);assert.ok(want>=450);
  await scan();assert.equal(await queued(ep),want);await scan();assert.equal(await queued(ep),want,'reading again queues nothing new');
 });
 await S.run('6b a scan that dies part-way resumes without losing or repeating events',async()=>{
  const ts=new Date(Date.now()-1800_000).toISOString(),ep=await endpoint('1 hour');await bulk(250,'interrupted-',ts);const want=await expectedFor(ep);
  await q('DROP TABLE IF EXISTS zz_flag');await q('CREATE TABLE zz_flag(crash boolean)');await q('INSERT INTO zz_flag VALUES(true)');
  await q("CREATE OR REPLACE FUNCTION zz_die() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF (SELECT crash FROM zz_flag LIMIT 1) AND (SELECT count(*) FROM webhook_deliveries WHERE endpoint_id=NEW.endpoint_id)>=120 THEN RAISE EXCEPTION 'simulated crash'; END IF; RETURN NEW; END $$");
  await q('CREATE TRIGGER zz_die BEFORE INSERT ON webhook_deliveries FOR EACH ROW EXECUTE FUNCTION zz_die()');
  try{await assert.rejects(scan(),/simulated crash/);const part=await queued(ep);assert.ok(part>0&&part<want,'part of the window was queued before the crash ('+part+' of '+want+')');
   await q('UPDATE zz_flag SET crash=false');await scan();assert.equal(await queued(ep),want,'nothing lost, nothing repeated');await scan();assert.equal(await queued(ep),want);
  }finally{await q('DROP TRIGGER IF EXISTS zz_die ON webhook_deliveries');await q('DROP TABLE IF EXISTS zz_flag');}
 });
 await S.run('6c a transaction that commits late is not skipped',async()=>{
  const ep=await endpoint('1 hour');const c=newClient();await c.connect();
  try{await c.query('BEGIN');await c.query("INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name,created_at) VALUES($1,$2,gen_random_uuid(),$3,'Late',now()-interval '2 minutes')",[A.org,A.seller,'late-'+R().slice(0,8)+'@c.test']);
   await scan();const before=await queued(ep); // the cursor moves past the uncommitted row
   await c.query('COMMIT');await scan();assert.equal(await queued(ep),before+1,'the late row is found on the next pass');
   await scan();assert.equal(await queued(ep),before+1,'and only once');
  }finally{await c.end().catch(()=>{});}
 });
 await S.run('6d a new endpoint does not receive events from before it existed',async()=>{
  if(legacy)return;const ts=new Date(Date.now()-120_000).toISOString();await bulk(5,'before-',ts); // 2 minutes ago: inside the look-back, but before the endpoint
  const id=R();await q("INSERT INTO webhook_endpoints(organisation_id,seller_id,id,url,secret_box,events,created_by) VALUES($1,$2,$3,'https://hooks.example.com/x','x',ARRAY['customer.created'],$4)",[A.org,A.seller,id,A.admin]);
  await q("INSERT INTO webhook_cursors(organisation_id,seller_id,endpoint_id,event_type,at,after_id,floor_at) VALUES($1,$2,$3,'customer.created',now(),'00000000-0000-0000-0000-000000000000',now())",[A.org,A.seller,id]);
  await scan();assert.equal(await queued(id),0,'nothing from before the endpoint was created');await bulk(3,'after-',new Date(Date.now()+1000).toISOString());await scan();assert.equal(await queued(id),3);
 });
 // ================= 8. tenant isolation is verified by what the role can actually do
 const asRole=async(role:string|null,fn:(q:(s:string,a?:unknown[])=>Promise<any[]>)=>Promise<void>)=>{const c=newClient();await c.connect();try{if(role)await c.query('SET ROLE '+role);await fn(async(s,a=[])=>(await c.query(s,a)).rows);}finally{await c.end().catch(()=>{});}};
 const problems=async(role:string|null)=>{let out:string[]=[];await asRole(role,async(qq)=>{out=await (conn as any).tenantIsolationProblems(qq);});return out;};
 await S.run('8a the restricted runtime role passes',async()=>{assert.deepEqual(await problems('plixfen_runtime'),[]);});
 await S.run('8b the table owner (and anyone who can act as it) fails',async()=>{
  const owner=(await q("SELECT tableowner FROM pg_tables WHERE tablename='memberships' AND schemaname='public'")).rows[0].tableowner;
  assert.ok((await problems(owner)).length>0,'the owner is not restricted');
  await q('DROP OWNED BY zz_member').catch(()=>{});await q('DROP ROLE IF EXISTS zz_member');await q('CREATE ROLE zz_member NOLOGIN INHERIT');await q('GRANT '+owner+' TO zz_member');
  try{assert.ok((await problems('zz_member')).some(p=>/owner/i.test(p)),'a member of the owner role inherits its rights');}finally{await q('DROP OWNED BY zz_member');await q('DROP ROLE zz_member');}
 });
 await S.run('8c a role that bypasses row-level security fails',async()=>{
  await q('DROP OWNED BY zz_bypass').catch(()=>{});await q('DROP ROLE IF EXISTS zz_bypass');await q('CREATE ROLE zz_bypass NOLOGIN BYPASSRLS');await q('GRANT USAGE ON SCHEMA public TO zz_bypass');
  try{assert.ok((await problems('zz_bypass')).some(p=>/bypass/i.test(p)));}finally{await q('DROP OWNED BY zz_bypass');await q('DROP ROLE zz_bypass');}
 });
 await S.run('8d a tenant table without row-level security fails',async()=>{
  await q('DROP TABLE IF EXISTS zz_norls');await q('CREATE TABLE zz_norls(organisation_id uuid NOT NULL,x int)');
  try{assert.ok((await problems('plixfen_runtime')).some(p=>/zz_norls/.test(p)),'the table is named');}finally{await q('DROP TABLE zz_norls');}
 });
 await S.run('8e a policy that does not actually separate tenants fails the live probe',async()=>{
  // an audit-style table that is RLS-enabled but whose policy lets every row through
  await q('DROP TABLE IF EXISTS zz_leaky');await q('CREATE TABLE zz_leaky(organisation_id uuid NOT NULL,id uuid)');await q('ALTER TABLE zz_leaky ENABLE ROW LEVEL SECURITY');
  await q('CREATE POLICY open_all ON zz_leaky AS PERMISSIVE FOR ALL TO plixfen_runtime USING (true) WITH CHECK (true)');await q('GRANT SELECT,INSERT,UPDATE,DELETE ON zz_leaky TO plixfen_runtime');
  try{assert.ok((await problems('plixfen_runtime')).some(p=>/zz_leaky/.test(p)&&/(separate|leak|probe)/i.test(p)));}finally{await q('DROP TABLE zz_leaky');}
 });
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001','42P01'].includes(e.code))throw e;}};
 await soft('DROP TRIGGER IF EXISTS zz_crash ON payment_exceptions');await soft('DROP TRIGGER IF EXISTS zz_die ON webhook_deliveries');await soft('DROP TABLE IF EXISTS zz_flag');
 for(const t of [A,B])for(const tb of ['webhook_deliveries','webhook_endpoints','manual_grants','payment_exceptions','merchant_accounts','web_sessions','storefront_registration','registration_events','terms_acceptances','audit_events'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[t.org]);
 await A.cleanup();await B.cleanup();await soft("DELETE FROM users WHERE email LIKE '%@pre.test' OR email LIKE '%@m.test' OR email LIKE '%@c.test'");await pool.end();
 S.finish();
}
