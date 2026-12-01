import {readFileSync} from 'node:fs';
import {pool,withSystem,tenantRlsConfigured} from './connection.ts';
import {configChecks} from '../domain/config-check.ts';
import {collectFacts} from './config-check.ts';
// A secret-free, personal-data-free snapshot to attach to a support request: versions, counts, settings by NAME (set / not set) and the state of the background work.
// Never contains emails, names, addresses, keys, tokens or message text.
const version=(()=>{try{return JSON.parse(readFileSync(new URL('../../package.json',import.meta.url),'utf8')).version as string;}catch{return 'unknown';}})();
const SETTINGS=['COOKIE_SECURE','PUBLIC_ORIGIN','AUTH_ENCRYPTION_KEY','MEDIA_ENCRYPTION_KEY','REQUIRE_PRIVILEGED_MFA','REQUIRE_EMAIL_VERIFICATION','ENABLE_PASSWORD_RESET','SMTP_HOST','SMTP_FROM','ALERT_WEBHOOK_URL','ALERT_EMAIL_TO','ALERT_REQUIRE_BACKUPS','METRICS_TOKEN','CUSTOM_DOMAIN_TARGET','ENABLE_STRIPE_TEST_CHECKOUT','ENABLE_PAYPAL_SANDBOX','ENABLE_PROVIDER_SANDBOX','TRUSTED_PROXY_HOPS','PG_TENANT_USER','LOG_ERROR_DETAIL'];
export async function diagnosticsReport(a:{organisationId:string;platformOperator:boolean}):Promise<string>{
 const lines:string[]=[];const add=(s='')=>lines.push(s);
 add('PlixFen diagnostics');add('Generated: '+new Date().toISOString());add('App version: '+version+' · Node '+process.version+' · uptime '+Math.round(process.uptime()/60)+' min · instance '+(process.env.INSTANCE_ID??'unnamed'));
 add('Database row-level security: '+(tenantRlsConfigured?'enforced':'NOT enforced'));add();
 const org=a.organisationId;const one=async(sql:string,args:unknown[]=[])=>(await pool.query(sql,args)).rows[0]??{};
 const w=await one("SELECT (SELECT count(*) FROM customer_accounts WHERE organisation_id=$1)::int AS customers,(SELECT count(*) FROM commercial_subscriptions WHERE organisation_id=$1 AND state='paid' AND period_end>now())::int AS active,(SELECT count(*) FROM media_servers WHERE organisation_id=$1)::int AS servers,(SELECT count(*) FROM media_servers WHERE organisation_id=$1 AND (last_discovery_at IS NULL OR last_discovery_at<now()-interval '1 day'))::int AS stale_servers,(SELECT count(*) FROM provider_jobs WHERE organisation_id=$1 AND state='failed')::int AS failed_jobs,(SELECT count(*) FROM provider_jobs WHERE organisation_id=$1 AND state='queued')::int AS queued_jobs,(SELECT count(*) FROM provider_jobs WHERE organisation_id=$1 AND state='queued' AND available_at<now()-interval '15 minutes')::int AS stuck_jobs,(SELECT count(*) FROM payment_exceptions WHERE organisation_id=$1 AND state='open')::int AS payment_checks,(SELECT count(*) FROM payment_disputes WHERE organisation_id=$1 AND state IN ('open','under_review'))::int AS open_disputes,(SELECT count(*) FROM reconciliation_findings WHERE organisation_id=$1 AND state='open')::int AS recon_open,(SELECT count(*) FROM custom_domains WHERE organisation_id=$1 AND state='failed')::int AS bad_domains",[org]);
 add('This workspace');for(const [k,v] of Object.entries(w))add('  '+k.replace(/_/g,' ')+': '+v);
 const aud=(await pool.query("SELECT action,count(*)::int AS n FROM audit_events WHERE organisation_id=$1 AND created_at>now()-interval '24 hours' GROUP BY action ORDER BY n DESC LIMIT 12",[org])).rows;add();add('Audit events in the last 24 hours (names and counts only)');for(const r of aud)add('  '+r.action+': '+r.n);if(!aud.length)add('  none');
 const f=await collectFacts(process.env);const checks=configChecks(f);
 add();add('Platform');add('  worker heartbeat: '+(f.workerHeartbeatAgeSeconds===null?'never':f.workerHeartbeatAgeSeconds+' s ago'));add('  last backup: '+(f.lastBackupOk===null?'never reported':(f.lastBackupOk?'ok':'FAILED')+(f.lastBackupAgeHours===null?'':', '+Math.round(f.lastBackupAgeHours)+' h ago')));add('  open critical alerts: '+f.openCriticalAlerts);
 const mig=await withSystem(()=>one('SELECT count(*)::int AS n,max(version) AS last FROM schema_migrations'));add('  migrations applied: '+mig.n+' (latest '+mig.last+')');
 add();add('Settings (set / not set; values are never shown)');for(const k of SETTINGS)add('  '+k+': '+(process.env[k]?'set':'not set'));
 add();add('Configuration findings (needing attention)');const bad=checks.filter(c=>c.severity==='critical'||c.severity==='warning');for(const c of bad)add('  ['+c.severity+'] '+c.title);if(!bad.length)add('  none');
 return lines.join('\n')+'\n';
}
