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
// Pool sizing: each node can hold up to PG_POOL_MAX connections, so (nodes x PG_POOL_MAX) must stay below the database's max_connections.
// Keep-alive and an idle timeout let a pool notice a failed-over or restarted database; application_name shows each node in pg_stat_activity.
const poolMax=Math.min(Math.max(Number(process.env.PG_POOL_MAX??10)||10,2),100);
// Every connection runs in UTC regardless of the server's default: calendar-day intervals ('30 days') are DST-aware in a local time zone and would
// make subscription periods 30 days +/- 1 hour, and date_trunc/::date would cut days at local midnight. (Works through poolers that reject startup options.)
// Also: a session may not sit idle inside a transaction for more than 5 minutes. Row timestamps are taken when a transaction starts, so a transaction that lingers would commit rows
// "in the past" that readers that already moved on would miss (the outbound webhook scanner re-reads the last 15 minutes to catch these; this keeps the lag well inside that).
// The pool waits for both before handing the connection out.
const onConnect=async(c:pg.ClientBase)=>{for(const sql of ["SET TIME ZONE 'UTC'","SET idle_in_transaction_session_timeout='5min'"])await c.query(sql).catch(()=>{});};
const options={onConnect,max:poolMax,connectionTimeoutMillis:5000,statement_timeout:10000,keepAlive:true,keepAliveInitialDelayMillis:10000,idleTimeoutMillis:30000,application_name:'plixfen-'+(process.env.INSTANCE_ID||'node').slice(0,40)};
const systemPool=new pg.Pool(options);
// A separate least-privilege credential is used for tenant contexts when configured.
// Without it (development installs running as the database owner) a single pool is
// used and PostgreSQL does not enforce RLS for that owner; see README.
export const tenantRlsConfigured=Boolean(process.env.PG_TENANT_USER);
const tenantPool=tenantRlsConfigured?new pg.Pool({...options,user:process.env.PG_TENANT_USER,password:process.env.PG_TENANT_PASSWORD}):systemPool;
type AnyQuery=(...args:any[])=>Promise<any>;
// An idle connection that the server drops (failover, restart) emits 'error'; without a listener that would crash the process.
for(const p of new Set([systemPool,tenantPool]))p.on('error',e=>console.warn('Idle database connection lost; the pool will reconnect:',(e as {code?:string}).code??e.name));
// Errors that mean "the server was not reachable / was going away" (safe to retry before a statement has run, and for plain reads).
export const transientDbError=(e:unknown)=>{const x=e as {code?:string;message?:string};return ['ECONNREFUSED','ECONNRESET','ETIMEDOUT','ENOTFOUND','EPIPE','57P01','57P02','57P03','08000','08001','08003','08004','08006'].includes(x?.code??'')||/Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error/.test(x?.message??'');};
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function connectRetry(p:pg.Pool){for(let i=0;;i++){try{return await p.connect();}catch(e){if(i>=3||!transientDbError(e))throw e;await sleep(250*3**i);}}}
async function acquire(){
 const ctx=currentContext();
 if(ctx.kind==='system')return {client:await connectRetry(systemPool),bound:false};
 const client=await connectRetry(tenantPool);
 try{await client.query("SELECT set_config('app.org_id',$1,false)",[ctx.organisationId]);}catch(e){client.release(true);throw e;}
 return {client,bound:true};
}
async function release(client:pg.PoolClient,bound:boolean){
 if(!bound){client.release();return;}
 try{await client.query("SELECT set_config('app.org_id','',false)");client.release();}catch{client.release(true);}
}
export const pool={
 async query(...args:any[]){
  // One retry for plain SELECTs that hit a dropped connection (e.g. just after a database failover). Writes are never retried: the outcome would be unknown.
  for(let attempt=0;;attempt++){const {client,bound}=await acquire();try{return await (client.query as AnyQuery)(...args);}catch(e){const text=typeof args[0]==='string'?args[0]:args[0]?.text;if(attempt===0&&transientDbError(e)&&/^\s*select\b/i.test(String(text??''))){await sleep(200);continue;}throw e;}finally{await release(client,bound);}}
 },
 async connect(){
  const {client,bound}=await acquire();let released=false;
  const originalRelease=client.release.bind(client);
  client.release=((err?:boolean|Error)=>{if(released)return;released=true;if(!bound||err){originalRelease(err);return;}client.query("SELECT set_config('app.org_id','',false)").then(()=>originalRelease(),()=>originalRelease(true));}) as typeof client.release;
  return client;
 },
 async end(){await systemPool.end();if(tenantPool!==systemPool)await tenantPool.end();}
} as {query:pg.Pool['query'];connect:()=>Promise<pg.PoolClient>;end:()=>Promise<void>};
const migrations=[['002','002_accounts.sql'],['003','003_commerce.sql'],['004','004_media.sql'],['005','005_invitations.sql'],['006','006_payments.sql'],['007','007_credit_holds.sql'],['008','008_operations.sql'],['009','009_platform_security.sql'],['010','010_sandbox_delivery.sql'],['011','011_immutable_plans.sql'],['012','012_checkout_extensions.sql'],['013','013_manual_holds.sql'],['014','014_checkout_funding.sql'],['015','015_reseller_test_funding.sql'],['016','016_stripe_connect.sql'],['017','017_plan_changes.sql'],['018','018_refund_reconciliation.sql'],['019','019_password_reset.sql'],['020','020_sandbox_capabilities.sql'],['021','021_recurring.sql'],['022','022_paypal.sql'],['023','023_migration_execution.sql'],['024','024_wholesale_purchases.sql'],['025','025_notifications.sql'],['026','026_platform_billing.sql'],['027','027_promotions.sql'],['028','028_trials.sql'],['029','029_stripe_onboarding.sql'],['030','030_winback.sql'],['031','031_refund_requests.sql'],['032','032_membership_recurring.sql'],['033','033_seerr.sql'],['034','034_row_level_security.sql'],['035','035_seller_branding.sql'],['036','036_paypal_recurring.sql'],['037','037_wholesale_refunds.sql'],['038','038_reconciliation.sql'],['039','039_inbox.sql'],['040','040_registration.sql'],['041','041_platform_invoicing.sql'],['042','042_policy_rls.sql'],['043','043_membership_repricing.sql'],['044','044_email_verification.sql'],['045','045_backup_reports.sql'],['046','046_recurring_plan_changes.sql'],['047','047_seerr_enforcement.sql'],['048','048_zero_charge_changes.sql'],['049','049_migration_recovery.sql'],['050','050_customer_credits.sql'],['051','051_onboarding.sql'],['052','052_portal_activity.sql'],['053','053_custom_domains.sql'],['054','054_currencies.sql'],['055','055_high_availability.sql'],['056','056_seller_smtp.sql'],['057','057_scale_indexes.sql'],['058','058_ops_alerts.sql'],['059','059_stepup_expenses.sql'],['060','060_manual_grants.sql'],['061','061_disputes.sql'],['062','062_terms.sql'],['063','063_impersonation.sql'],['064','064_payment_exceptions.sql'],['065','065_trial_abuse.sql'],['066','066_seller_tax.sql'],['067','067_support_role.sql'],['068','068_broadcasts.sql'],['069','069_developer.sql'],['070','070_webhook_dedupe.sql'],['071','071_verification_provenance.sql'],['072','072_repair_source_and_exception_codes.sql'],['073','073_webhook_cursors.sql'],['074','074_refund_failed_state.sql'],['075','075_reissue_voided_invoice.sql'],['076','076_customer_care.sql']];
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

// Production guard: with REQUIRE_TENANT_RLS=true (set by compose.secure.yaml) the server refuses to start unless tenant requests really run as a role that
// row-level security applies to, and the database is set up so that it actually separates tenants. A missing or over-privileged tenant role then stops the deploy
// instead of silently dropping tenant isolation.
type Rows=(sql:string,args?:unknown[])=>Promise<any[]>;
// Returns a list of problems (empty means isolation is in force for the role this session runs as). Checks what the role can really do, not only its flags:
//  1. it is not a superuser and does not have BYPASSRLS;
//  2. it does not own any table, nor inherit the rights of a table owner (owners are exempt from RLS unless forced);
//  3. every table with an organisation_id column has RLS switched on and a policy that applies to this role;
//  4. those policies actually compare organisation_id with the request's organisation (a policy of "true" does not separate anyone);
//  5. a live probe: with a made-up organisation as the request context, no row of any tenant table is visible.
export async function tenantIsolationProblems(q:Rows):Promise<string[]>{
 const out:string[]=[];
 const me=(await q('SELECT current_user AS name,r.rolsuper,r.rolbypassrls FROM pg_roles r WHERE r.rolname=current_user'))[0];
 if(!me)return ['The current database role could not be read'];
 if(me.rolsuper)out.push('Role '+me.name+' is a superuser, so row-level security does not apply to it');
 if(me.rolbypassrls)out.push('Role '+me.name+' has BYPASSRLS, so row-level security does not apply to it');
 const owned=await q("SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND pg_has_role(current_user,c.relowner,'USAGE') ORDER BY 1 LIMIT 5");
 if(owned.length)out.push('Role '+me.name+' is the owner of (or inherits the rights of the owner of) tables such as '+owned.map(r=>r.relname).join(', ')+'; table owners are not subject to row-level security');
 const tenant=await q("SELECT c.relname,c.relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='organisation_id' AND NOT a.attisdropped) ORDER BY 1");
 for(const t of tenant.filter(t=>!t.relrowsecurity))out.push('Table '+t.relname+' has an organisation_id column but row-level security is not enabled on it');
 const guarded=tenant.filter(t=>t.relrowsecurity).map(t=>t.relname as string);
 const pol=await q("SELECT tablename,cmd,qual,with_check FROM pg_policies WHERE schemaname='public' AND permissive='PERMISSIVE' AND (roles @> ARRAY[current_user::name] OR roles @> ARRAY['public'::name])");
 for(const t of guarded){const mine=pol.filter(p=>p.tablename===t);
  if(!mine.length){out.push('Table '+t+' has no policy that applies to role '+me.name);continue;}
  const weak=mine.filter(p=>(p.cmd!=='INSERT'&&!/app_org\(\)/.test(String(p.qual??'')))||(p.cmd!=='SELECT'&&p.cmd!=='DELETE'&&!/app_org\(\)/.test(String(p.with_check??p.qual??''))));
  if(weak.length)out.push('Table '+t+' has a policy that does not separate tenants (it does not compare organisation_id with the request\'s organisation)');}
 // Live probe, rolled back: pretend to be a request for an organisation that does not exist; nothing may be visible. Each table is probed inside its own savepoint, so a refused
 // statement does not leave the transaction aborted and hide the tables after it. "Permission denied" is the expected answer for a table the role cannot read (nothing is visible);
 // any other error means the probe could not be trusted, so it fails startup instead of being ignored.
 await q('BEGIN');try{await q("SELECT set_config('app.org_id',$1,true)",['00000000-0000-4000-8000-00000000dead']);
  for(const t of guarded){await q('SAVEPOINT tenant_probe');let leaked:any[]=[];
   try{leaked=await q('SELECT 1 FROM public."'+t.replace(/"/g,'""')+'" WHERE organisation_id IS DISTINCT FROM $1::uuid LIMIT 1',['00000000-0000-4000-8000-00000000dead']);await q('RELEASE SAVEPOINT tenant_probe');}
   catch(e:any){await q('ROLLBACK TO SAVEPOINT tenant_probe');if(e?.code!=='42501')throw Error('Live isolation probe failed unexpectedly on table '+t+' ('+(e?.code??'unknown')+': '+String(e?.message??e).slice(0,120)+')');}
   if(leaked.length)out.push('Live probe: rows of table '+t+' are visible to a request for a different organisation (policy leak)');}
 }finally{await q('ROLLBACK').catch(()=>{});}
 return out;
}
export async function assertTenantIsolation(){
 if(process.env.REQUIRE_TENANT_RLS!=='true')return;
 if(!tenantRlsConfigured)throw Error('REQUIRE_TENANT_RLS is set but PG_TENANT_USER is not: tenant isolation would not be enforced');
 const c=await tenantPool.connect();try{const problems=await tenantIsolationProblems(async(sql,args)=>(await c.query(sql,args as any[])).rows);
  if(problems.length)throw Error('Tenant isolation is not in force; refusing to start:\n - '+problems.join('\n - '));}finally{c.release();}
}
