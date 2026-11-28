import {pool,migrate} from '../../packages/db/connection.ts';
const password=process.env.PG_RUNTIME_PASSWORD??'';
if(process.env.PG_RUNTIME_ROLE==='true'||password.length<24||Buffer.byteLength(password)>256||password.includes('\0'))throw Error('Invalid migration service runtime credential');
await migrate();
const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(183761449)');
 const existing=await c.query("SELECT rolname FROM pg_roles WHERE rolname='plixfen_runtime'");
 const statement=(await c.query("SELECT format($1::text,$2::text) AS sql",[(existing.rowCount?'ALTER ROLE':'CREATE ROLE')+" plixfen_runtime LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS",password])).rows[0].sql;
 await c.query(statement);
 // This role owns no schema or tables. Application writes use narrowly scoped
 // SQL and immutable-history tables are insert/read-only for the runtime.
 await c.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
 await c.query('GRANT USAGE ON SCHEMA public TO plixfen_runtime');
 await c.query('GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO plixfen_runtime');
 await c.query('REVOKE INSERT,UPDATE,DELETE ON schema_migrations FROM plixfen_runtime');
 await c.query('REVOKE UPDATE,DELETE ON audit_events,credit_entries,payment_events,payment_transactions,paid_value_intervals,subscription_plan_history,recurring_invoice_receipts,reseller_test_funding,wholesale_rate_versions,reseller_membership_receipts,retail_promotion_redemptions FROM plixfen_runtime');
 await c.query('GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO plixfen_runtime');
 await c.query('COMMIT');console.log('Database migrated; non-owner runtime role configured');
}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();await pool.end();}
