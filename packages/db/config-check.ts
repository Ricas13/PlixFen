import {pool,withSystem,tenantRlsConfigured} from './connection.ts';
import {configChecks,type ConfigFacts} from '../domain/config-check.ts';
// Reads a handful of facts (counts and ages, never personal data or secrets) and runs the pure checks.
export async function collectFacts(env:Record<string,string|undefined>=process.env):Promise<ConfigFacts>{
 return withSystem(async()=>{
  const one=async(sql:string)=>(await pool.query(sql)).rows[0]??{};
  const hb=await one("SELECT extract(epoch FROM now()-last_seen_at)::int AS age FROM worker_heartbeats WHERE worker_name='operations'");
  const bk=await one("SELECT (SELECT ok FROM backup_reports ORDER BY finished_at DESC LIMIT 1) AS last_ok,extract(epoch FROM now()-max(finished_at) FILTER (WHERE ok))/3600 AS age,count(*)::int AS n FROM backup_reports");
  const staff=await one("SELECT count(DISTINCT m.user_id)::int AS total,count(DISTINCT m.user_id) FILTER (WHERE NOT EXISTS(SELECT 1 FROM user_totp t WHERE t.user_id=m.user_id))::int AS without FROM memberships m WHERE m.role IN ('admin','reseller')");
  const alerts=await one("SELECT count(*)::int AS n FROM ops_alerts WHERE severity='critical' AND state IN ('open','acknowledged')");
  return {env,rowLevelSecurity:tenantRlsConfigured,staffTotal:Number(staff.total??0),staffWithoutTwoFactor:Number(staff.without??0),workerHeartbeatAgeSeconds:hb.age===undefined?null:Number(hb.age),
   lastBackupOk:bk.n>0?Boolean(bk.last_ok):null,lastBackupAgeHours:bk.age===null||bk.age===undefined?null:Number(bk.age),openCriticalAlerts:Number(alerts.n??0),migrationsPending:false};
 });
}
export const runConfigChecks=async()=>configChecks(await collectFacts());
