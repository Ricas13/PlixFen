import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {pool,migrate,withTenant,withSystem,tenantRlsConfigured} from '../packages/db/connection.ts';
// Requires the hardened role split (compose.secure.yaml): default credential is plixfen_system,
// tenant requests use plixfen_runtime. This test attempts to cross tenant boundaries.
assert.ok(tenantRlsConfigured,'PG_TENANT_USER must be configured');
await migrate();
const a=randomUUID(),b=randomUUID(),sa=randomUUID(),sb=randomUUID(),ca=randomUUID(),cb=randomUUID();
try{
 await withSystem(async()=>{
  for(const [o,s,c,n] of [[a,sa,ca,'A'],[b,sb,cb,'B']]){
   await pool.query('INSERT INTO organisations VALUES($1,$2)',[o,'RLS '+n]);
   await pool.query("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);
   await pool.query('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[o,s,c,n+'@example.test','Customer '+n]);
  }
 });
 const roles=await withTenant(a,()=>pool.query("SELECT current_user AS u,(SELECT rolbypassrls FROM pg_roles WHERE rolname=current_user) AS bypass,(SELECT rolsuper FROM pg_roles WHERE rolname=current_user) AS super"));
 assert.equal(roles.rows[0].u,'plixfen_runtime');assert.equal(roles.rows[0].bypass,false);assert.equal(roles.rows[0].super,false);
 // Missing WHERE clause must still only see the bound tenant.
 const seen=await withTenant(a,()=>pool.query('SELECT organisation_id,id FROM customer_accounts'));
 assert.deepEqual(seen.rows.map(r=>r.id),[ca]);
 assert.equal((await withTenant(a,()=>pool.query('SELECT 1 FROM customer_accounts WHERE id=$1',[cb]))).rowCount,0,'IDOR by id');
 assert.deepEqual((await withTenant(a,()=>pool.query('SELECT id FROM organisations'))).rows.map(r=>r.id),[a]);
 // Writes into or against another tenant fail or affect nothing.
 await assert.rejects(withTenant(a,()=>pool.query('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[b,sb,randomUUID(),'x@example.test','Injected'])),/row-level security/);
 assert.equal((await withTenant(a,()=>pool.query("UPDATE customer_accounts SET display_name='pwned' WHERE id=$1",[cb]))).rowCount,0);
 assert.equal((await withTenant(a,()=>pool.query('DELETE FROM customer_accounts WHERE id=$1',[cb]))).rowCount,0);
 assert.equal((await withSystem(()=>pool.query('SELECT display_name FROM customer_accounts WHERE id=$1',[cb]))).rows[0].display_name,'Customer B');
 // Moving a row into another tenant is rejected by WITH CHECK.
 await assert.rejects(withTenant(a,()=>pool.query('UPDATE customer_accounts SET organisation_id=$1,seller_id=$2 WHERE id=$3',[b,sb,ca])),/row-level security|violates/);
 // Transactions on a pinned connection keep the binding, and it is cleared on release.
 const c=await withTenant(b,()=>pool.connect());
 try{await c.query('BEGIN');assert.deepEqual((await c.query('SELECT id FROM customer_accounts')).rows.map(r=>r.id),[cb]);await c.query('ROLLBACK');}finally{c.release();}
 // Concurrent tenants never observe each other's binding.
 const results=await Promise.all(Array.from({length:40},(_,i)=>withTenant(i%2?a:b,()=>pool.query('SELECT id FROM customer_accounts'))));
 results.forEach((r,i)=>assert.deepEqual(r.rows.map(x=>x.id),[i%2?ca:cb]));
 // A raw tenant-role connection with no tenant bound sees nothing and cannot read cross-tenant operations tables.
 const raw=new pg.Client({user:process.env.PG_TENANT_USER,password:process.env.PG_TENANT_PASSWORD});await raw.connect();
 try{
  assert.equal((await raw.query('SELECT 1 FROM customer_accounts')).rowCount,0);
  assert.equal((await raw.query('SELECT 1 FROM organisations')).rowCount,0);
  await raw.query('SELECT 1 FROM worker_heartbeats');await assert.rejects(raw.query("INSERT INTO worker_heartbeats VALUES('x',now(),'x')"),/permission denied/);
  await assert.rejects(raw.query('SELECT 1 FROM password_reset_requests'),/permission denied/);
  await assert.rejects(raw.query('INSERT INTO platform_operators(user_id) VALUES(gen_random_uuid())'),/permission denied/);
  await assert.rejects(raw.query("SET ROLE plixfen_system"),/permission denied|cannot set role/);
 }finally{await raw.end();}
 // Every table carrying organisation_id must have RLS enabled with a tenant policy (guards future migrations).
 const gaps=await withSystem(()=>pool.query("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind='r' AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='organisation_id' AND NOT a.attisdropped) AND (NOT c.relrowsecurity OR NOT EXISTS(SELECT 1 FROM pg_policies p WHERE p.tablename=c.relname AND p.policyname='tenant_isolation'))"));
 assert.deepEqual(gaps.rows,[],'tables missing tenant RLS');
 console.log('Row-level security, role separation and cross-tenant bypass attempts verified');
}finally{await pool.end();}
