import {pool,migrate} from '../../packages/db/connection.ts';
// The migration service is the only process holding the database owner credential.
// It creates two login roles with separate secrets:
//  - plixfen_runtime: authenticated tenant requests, constrained by row-level security
//  - plixfen_system:  pre-authentication flows, webhooks, workers and platform operators
const runtimePassword=process.env.PG_RUNTIME_PASSWORD??'',systemPassword=process.env.PG_SYSTEM_PASSWORD??'';
function validSecret(p:string){return p.length>=24&&Buffer.byteLength(p)<=256&&!p.includes('\0');}
if(process.env.PG_RUNTIME_ROLE==='true'||!validSecret(runtimePassword)||!validSecret(systemPassword)||runtimePassword===systemPassword)throw Error('Invalid migration service role credentials: set distinct PG_RUNTIME_PASSWORD and PG_SYSTEM_PASSWORD of at least 24 characters');
await migrate();
const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(183761449)');
 for(const [role,password] of [['plixfen_runtime',runtimePassword],['plixfen_system',systemPassword]] as const){
  const statement=(await c.query("SELECT format('ALTER ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS',$1::text,$2::text) AS sql",[role,password])).rows[0].sql;
  await c.query(statement);
  await c.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await c.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
  await c.query(`GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
  await c.query(`REVOKE INSERT,UPDATE,DELETE ON schema_migrations FROM ${role}`);
  // Append-only financial and audit history.
  await c.query(`REVOKE UPDATE,DELETE ON audit_events,credit_entries,payment_events,payment_transactions,paid_value_intervals,subscription_plan_history,recurring_invoice_receipts,reseller_test_funding,wholesale_rate_versions,reseller_membership_receipts,retail_promotion_redemptions,customer_value_credits,customer_credit_applications FROM ${role}`);
 }
 await c.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
 // Tenant role: no access to cross-tenant operational tables; read-only platform identity.
 await c.query('REVOKE ALL ON schema_migrations,password_reset_requests,worker_heartbeats,email_verifications,backup_reports,rate_limits,key_fingerprints,ops_alerts FROM plixfen_runtime');
 await c.query('GRANT SELECT ON worker_heartbeats TO plixfen_runtime');
 await c.query('REVOKE INSERT,UPDATE,DELETE ON platform_operators FROM plixfen_runtime');
 await c.query('COMMIT');console.log('Database migrated; tenant (RLS) and system roles configured');
}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();await pool.end();}
