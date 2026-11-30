import pg from 'pg';
import {readFileSync} from 'node:fs';
import {AsyncLocalStorage} from 'node:async_hooks';
// Database access contexts. "system" (also the default when no context is
// entered) is for pre-authentication flows, webhooks, workers and platform
// operators. "tenant" is entered after a session is authenticated and routes
// queries through the row-level-security restricted role with the tenant id
// bound to the connection, so a missing WHERE clause cannot cross tenants.
type DbContext={kind:'tenant';organisationId:string}|{kind:'system'};
const contextStore=new AsyncLocalStorage<DbContext>();
const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function enterTenant(organisationId:string){if(!uuidPattern.test(organisationId))throw Error('invalid_tenant');contextStore.enterWith({kind:'tenant',organisationId});}
export function enterSystem(){contextStore.enterWith({kind:'system'});}
export function withTenant<T>(organisationId:string,fn:()=>Promise<T>){if(!uuidPattern.test(organisationId))throw Error('invalid_tenant');return contextStore.run({kind:'tenant',organisationId},fn);}
export function withSystem<T>(fn:()=>Promise<T>){return contextStore.run({kind:'system'},fn);}
export function currentContext(){return contextStore.getStore()??{kind:'system'} as DbContext;}
const options={max:10,connectionTimeoutMillis:5000,statement_timeout:10000};
const systemPool=new pg.Pool(options);
// A separate least-privilege credential is used for tenant contexts when configured.
// Without it (development installs running as the database owner) a single pool is
// used and PostgreSQL does not enforce RLS for that owner; see README.
export const tenantRlsConfigured=Boolean(process.env.PG_TENANT_USER);
const tenantPool=tenantRlsConfigured?new pg.Pool({...options,user:process.env.PG_TENANT_USER,password:process.env.PG_TENANT_PASSWORD}):systemPool;
type AnyQuery=(...args:any[])=>Promise<any>;
async function acquire(){
 const ctx=currentContext();
 if(ctx.kind==='system')return {client:await systemPool.connect(),bound:false};
 const client=await tenantPool.connect();
 try{await client.query("SELECT set_config('app.org_id',$1,false)",[ctx.organisationId]);}catch(e){client.release(true);throw e;}
 return {client,bound:true};
}
async function release(client:pg.PoolClient,bound:boolean){
 if(!bound){client.release();return;}
 try{await client.query("SELECT set_config('app.org_id','',false)");client.release();}catch{client.release(true);}
}
export const pool={
 async query(...args:any[]){const {client,bound}=await acquire();try{return await (client.query as AnyQuery)(...args);}finally{await release(client,bound);}},
 async connect(){
  const {client,bound}=await acquire();let released=false;
  const originalRelease=client.release.bind(client);
  client.release=((err?:boolean|Error)=>{if(released)return;released=true;if(!bound||err){originalRelease(err);return;}client.query("SELECT set_config('app.org_id','',false)").then(()=>originalRelease(),()=>originalRelease(true));}) as typeof client.release;
  return client;
 },
 async end(){await systemPool.end();if(tenantPool!==systemPool)await tenantPool.end();}
} as {query:pg.Pool['query'];connect:()=>Promise<pg.PoolClient>;end:()=>Promise<void>};
const migrations=[['002','002_accounts.sql'],['003','003_commerce.sql'],['004','004_media.sql'],['005','005_invitations.sql'],['006','006_payments.sql'],['007','007_credit_holds.sql'],['008','008_operations.sql'],['009','009_platform_security.sql'],['010','010_sandbox_delivery.sql'],['011','011_immutable_plans.sql'],['012','012_checkout_extensions.sql'],['013','013_manual_holds.sql'],['014','014_checkout_funding.sql'],['015','015_reseller_test_funding.sql'],['016','016_stripe_connect.sql'],['017','017_plan_changes.sql'],['018','018_refund_reconciliation.sql'],['019','019_password_reset.sql'],['020','020_sandbox_capabilities.sql'],['021','021_recurring.sql'],['022','022_paypal.sql'],['023','023_migration_execution.sql'],['024','024_wholesale_purchases.sql'],['025','025_notifications.sql'],['026','026_platform_billing.sql'],['027','027_promotions.sql'],['028','028_trials.sql'],['029','029_stripe_onboarding.sql'],['030','030_winback.sql'],['031','031_refund_requests.sql'],['032','032_membership_recurring.sql'],['033','033_seerr.sql'],['034','034_row_level_security.sql'],['035','035_seller_branding.sql'],['036','036_paypal_recurring.sql'],['037','037_wholesale_refunds.sql'],['038','038_reconciliation.sql'],['039','039_inbox.sql'],['040','040_registration.sql'],['041','041_platform_invoicing.sql'],['042','042_policy_rls.sql'],['043','043_membership_repricing.sql'],['044','044_email_verification.sql'],['045','045_backup_reports.sql'],['046','046_recurring_plan_changes.sql'],['047','047_seerr_enforcement.sql'],['048','048_zero_charge_changes.sql'],['049','049_migration_recovery.sql'],['050','050_customer_credits.sql'],['051','051_onboarding.sql'],['052','052_portal_activity.sql'],['053','053_custom_domains.sql'],['054','054_currencies.sql']];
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
