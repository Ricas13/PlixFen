import assert from 'node:assert/strict';import {pool,migrate} from '../packages/db/connection.ts';
try{
 await migrate();
 const r=await pool.query("SELECT current_user AS name,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls FROM pg_roles WHERE rolname=current_user");assert.equal(r.rows[0].name,'plixfen_system');for(const field of ['rolsuper','rolcreatedb','rolcreaterole','rolbypassrls'])assert.equal(r.rows[0][field],false);
 assert.equal((await pool.query("SELECT has_schema_privilege(current_user,'public','CREATE') AS allowed")).rows[0].allowed,false);
 await assert.rejects(pool.query('CREATE TABLE public.runtime_should_fail(id int)'),/permission denied/);
 await assert.rejects(pool.query("UPDATE schema_migrations SET version=version WHERE false"),/permission denied/);
 await assert.rejects(pool.query("DELETE FROM payment_transactions WHERE false"),/permission denied/);
 await assert.rejects(pool.query("UPDATE audit_events SET action=action WHERE false"),/permission denied/);
 assert.ok((await pool.query('SELECT count(*) FROM organisations')).rowCount);
 assert.notEqual(process.env.PGPASSWORD,process.env.PG_TENANT_PASSWORD,'tenant and system credentials must differ');
 console.log('Non-owner system role and immutable-history boundaries verified');
}finally{await pool.end();}
