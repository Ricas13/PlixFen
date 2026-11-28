import pg from 'pg';
import {readFileSync} from 'node:fs';
export const pool=new pg.Pool({max:10,connectionTimeoutMillis:5000,statement_timeout:10000});
export async function migrate(){
 const c=await pool.connect();
 try{
  await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(183761442)');
  await c.query('CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
  const initial=await c.query("SELECT to_regclass('public.organisations') AS existing");
  if(!initial.rows[0].existing){const sql=readFileSync(new URL('./migrations/001_foundation.sql',import.meta.url),'utf8').replace(/^BEGIN;\s*/,'').replace(/COMMIT;\s*$/,'');await c.query(sql);}
  await c.query("INSERT INTO schema_migrations(version) VALUES('001') ON CONFLICT DO NOTHING");
  const r=await c.query("SELECT version FROM schema_migrations WHERE version='002'");
  if(!r.rowCount){await c.query(readFileSync(new URL('./migrations/002_accounts.sql',import.meta.url),'utf8'));await c.query("INSERT INTO schema_migrations(version) VALUES('002')");}
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
