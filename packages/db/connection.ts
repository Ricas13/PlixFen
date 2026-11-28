import pg from 'pg';
import {readFileSync} from 'node:fs';
export const pool=new pg.Pool({max:10,connectionTimeoutMillis:5000,statement_timeout:10000});
const migrations=[['002','002_accounts.sql'],['003','003_commerce.sql'],['004','004_media.sql'],['005','005_invitations.sql'],['006','006_payments.sql'],['007','007_credit_holds.sql'],['008','008_operations.sql'],['009','009_platform_security.sql'],['010','010_sandbox_delivery.sql'],['011','011_immutable_plans.sql'],['012','012_checkout_extensions.sql'],['013','013_manual_holds.sql'],['014','014_checkout_funding.sql'],['015','015_reseller_test_funding.sql'],['016','016_stripe_connect.sql'],['017','017_plan_changes.sql'],['018','018_refund_reconciliation.sql'],['019','019_password_reset.sql'],['020','020_sandbox_capabilities.sql'],['021','021_recurring.sql'],['022','022_paypal.sql'],['023','023_migration_execution.sql'],['024','024_wholesale_purchases.sql'],['025','025_notifications.sql'],['026','026_platform_billing.sql'],['027','027_promotions.sql'],['028','028_trials.sql'],['029','029_stripe_onboarding.sql'],['030','030_winback.sql'],['031','031_refund_requests.sql'],['032','032_membership_recurring.sql'],['033','033_seerr.sql']];
export async function migrate(){
 if(process.env.PG_RUNTIME_ROLE==='true'){const r=await pool.query('SELECT version FROM schema_migrations');const applied=new Set(r.rows.map(x=>String(x.version)));if(!applied.has('001')||migrations.some(([version])=>!applied.has(version)))throw Error('Database migrations must be applied by the migration service');return;}
 const c=await pool.connect();
 try{
  await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(183761442)');
  await c.query('CREATE TABLE IF NOT EXISTS schema_migrations(version text PRIMARY KEY, applied_at timestamptz DEFAULT now())');
  const initial=await c.query("SELECT to_regclass('public.organisations') AS existing");
  if(!initial.rows[0].existing){const sql=readFileSync(new URL('./migrations/001_foundation.sql',import.meta.url),'utf8').replace(/^BEGIN;\s*/,'').replace(/COMMIT;\s*$/,'');await c.query(sql);}
  await c.query("INSERT INTO schema_migrations(version) VALUES('001') ON CONFLICT DO NOTHING");
  for(const [version,filename] of migrations){
   const r=await c.query('SELECT version FROM schema_migrations WHERE version=$1',[version]);
   if(!r.rowCount){await c.query(readFileSync(new URL('./migrations/'+filename,import.meta.url),'utf8'));await c.query('INSERT INTO schema_migrations(version) VALUES($1)',[version]);}
  }
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
