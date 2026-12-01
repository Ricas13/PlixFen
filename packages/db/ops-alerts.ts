import {pool,withSystem} from './connection.ts';
import {hit} from './rate-limit.ts';
import {sendPlainEmail} from './inbox.ts';
// Built-in alerting for the platform operator. Checks read cross-tenant aggregates only (no customer data). An alert is OPENED when a check
// fails and RESOLVED when it passes; a notification goes out for new critical alerts at once, for warnings once they have persisted, again at a
// fixed interval until someone acknowledges, and once when it resolves. Delivery: webhook (ALERT_WEBHOOK_URL, https) and/or email (ALERT_EMAIL_TO).
export type Check={key:string;severity:'warning'|'critical';title:string;detail:string};
const one=async(sql:string,a:unknown[]=[])=>(await pool.query(sql,a)).rows[0]??{};
export async function evaluateChecks():Promise<Check[]>{
 return withSystem(async()=>{
  const out:Check[]=[];const add=(c:Check)=>out.push(c);
  const hb=await one("SELECT extract(epoch FROM now()-last_seen_at)::int AS age FROM worker_heartbeats WHERE worker_name='operations'");
  if(hb.age!==undefined&&hb.age>300)add({key:'worker_stale',severity:'critical',title:'Background worker stopped',detail:'No heartbeat for '+Math.round(hb.age/60)+' minutes. Renewals, emails and reconciliation are paused.'});
  const bk=await one("SELECT extract(epoch FROM now()-max(finished_at) FILTER (WHERE ok))::int AS age,(SELECT ok FROM backup_reports ORDER BY finished_at DESC LIMIT 1) AS last_ok,count(*)::int AS n FROM backup_reports");
  const mustBackup=process.env.ALERT_REQUIRE_BACKUPS==='true';
  if(bk.n===0&&mustBackup)add({key:'backup_missing',severity:'critical',title:'No backup has ever been reported',detail:'Run scripts/backup-offsite.sh and schedule it.'});
  else if(bk.n>0){if(bk.last_ok===false)add({key:'backup_failed',severity:'critical',title:'The last backup failed',detail:'Check the backup job output and run it again.'});if(bk.age==null||bk.age>108000)add({key:'backup_stale',severity:bk.age==null||bk.age>259200?'critical':'warning',title:'Backups are out of date',detail:bk.age==null?'No successful backup on record.':'Last good backup was '+Math.round(bk.age/3600)+' hours ago.'});}
  const rc=await one("SELECT extract(epoch FROM now()-max(finished_at))::int AS age,count(*)::int AS n FROM reconciliation_runs WHERE state='completed'").catch(()=>({n:0}));
  if(rc.n>0&&rc.age>172800)add({key:'reconciliation_stale',severity:'warning',title:'Payment reconciliation has not run for 2 days',detail:'Check the worker and processor credentials.'});
  const fj=await one("SELECT count(*)::int AS n FROM provider_jobs WHERE state='failed'");if(fj.n>0)add({key:'failed_jobs',severity:'warning',title:fj.n+' provisioning job(s) failed',detail:'Open Operations for the affected workspace and retry or fix the cause.'});
  const bl=await one("SELECT count(*)::int AS n FROM provider_jobs WHERE state='queued' AND available_at<now()-interval '15 minutes'").catch(()=>({n:0}));if(bl.n>0)add({key:'job_backlog',severity:'warning',title:bl.n+' job(s) waiting over 15 minutes',detail:'The worker may be stuck or a media server unreachable.'});
  const ns=await one("SELECT (SELECT count(*) FROM notification_outbox WHERE state='needs_review')::int+(SELECT count(*) FROM inbox_notifications WHERE email_state='needs_review')::int AS n");if(ns.n>0)add({key:'notifications_stuck',severity:'warning',title:ns.n+' notification(s) need review',detail:'Email or chat deliveries could not be confirmed. Check mail and webhook settings.'});
  const co=await one("SELECT count(*)::int AS n,max(extract(epoch FROM now()-created_at))::int AS age FROM reconciliation_findings WHERE state='open'").catch(()=>({n:0}));if(co.n>0&&co.age>86400)add({key:'reconciliation_open',severity:'warning',title:co.n+' payment difference(s) open for over a day',detail:'Review them under Reconciliation.'});
  const conn=await one("SELECT count(*)::float AS used,(SELECT setting::float FROM pg_settings WHERE name='max_connections') AS max FROM pg_stat_activity");if(conn.max>0&&conn.used/conn.max>0.8)add({key:'db_connections',severity:conn.used/conn.max>0.95?'critical':'warning',title:'Database connections nearly exhausted',detail:Math.round(conn.used)+' of '+Math.round(conn.max)+' in use. Lower PG_POOL_MAX or raise max_connections.'});
  const dm=await one("SELECT count(*)::int AS n FROM custom_domains WHERE state='failed'");if(dm.n>0)add({key:'domains_failed',severity:'warning',title:dm.n+' custom domain(s) stopped',detail:'DNS no longer matches. The sellers need to fix their records.'});
  return out;
 });
}
export type Notify=(a:{key:string;severity:string;title:string;detail:string;since:Date},kind:'opened'|'reminder'|'resolved')=>Promise<void>;
const webhookUrl=()=>{const u=process.env.ALERT_WEBHOOK_URL??'';try{const x=new URL(u);return x.protocol==='https:'&&!x.username&&!x.password?u:'';}catch{return '';}};
export const alertingConfigured=()=>Boolean(webhookUrl()||process.env.ALERT_EMAIL_TO);
export const defaultNotify:Notify=async(a,kind)=>{
 const prefix=kind==='resolved'?'RESOLVED':a.severity.toUpperCase();const text='['+prefix+'] '+a.title+(kind==='resolved'?'':' — '+a.detail);
 const tasks:Promise<unknown>[]=[];const url=webhookUrl();
 // "text" (Slack/Teams style) and "content" (Discord style) are both set so common chat webhooks work; extra fields serve generic receivers.
 if(url)tasks.push(fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{'Content-Type':'application/json'},body:JSON.stringify({text,content:text,key:a.key,severity:a.severity,status:kind==='resolved'?'resolved':'firing',title:a.title,detail:a.detail,since:a.since.toISOString(),instance:process.env.INSTANCE_ID??null})}).then(r=>{if(!r.ok)throw Error('webhook_failed');}));
 const to=process.env.ALERT_EMAIL_TO;if(to)tasks.push(sendPlainEmail(to,'PlixFen alert: '+a.title,text+'\n\nSince '+a.since.toISOString()+'\nAlert key: '+a.key));
 const results=await Promise.allSettled(tasks);if(tasks.length&&results.every(r=>r.status==='rejected'))throw Error('notify_failed');
};
const warnAfterMs=()=>Math.max(0,Number(process.env.ALERT_WARNING_AFTER_MIN??10))*60000;
const repeatMs=()=>Math.max(1,Number(process.env.ALERT_REPEAT_HOURS??6))*3600000;
export async function runAlerting(deps:{checks?:()=>Promise<Check[]>;notify?:Notify;now?:Date}={}){
 const now=deps.now??new Date(),notify=deps.notify??defaultNotify;const failing=await (deps.checks??evaluateChecks)();const keys=new Set(failing.map(c=>c.key));
 return withSystem(async()=>{
  const sent:string[]=[];
  for(const c of failing){
   await pool.query("INSERT INTO ops_alerts(key,severity,title,detail,state,first_seen,last_seen) VALUES($1,$2,$3,$4,'open',$5,$5) ON CONFLICT(key) DO UPDATE SET severity=excluded.severity,title=excluded.title,detail=excluded.detail,last_seen=$5,state=CASE WHEN ops_alerts.state='resolved' THEN 'open' ELSE ops_alerts.state END,first_seen=CASE WHEN ops_alerts.state='resolved' THEN $5 ELSE ops_alerts.first_seen END,notified_at=CASE WHEN ops_alerts.state='resolved' THEN NULL ELSE ops_alerts.notified_at END,notify_count=CASE WHEN ops_alerts.state='resolved' THEN 0 ELSE ops_alerts.notify_count END,resolved_at=NULL",[c.key,c.severity,c.title,c.detail.slice(0,500),now]);
  }
  const rows=(await pool.query("SELECT * FROM ops_alerts WHERE state IN ('open','acknowledged')")).rows;
  for(const r of rows){
   if(!keys.has(r.key)){await pool.query("UPDATE ops_alerts SET state='resolved',resolved_at=$2 WHERE key=$1",[r.key,now]);if(r.notified_at)try{await notify({key:r.key,severity:r.severity,title:r.title,detail:r.detail,since:new Date(r.first_seen)},'resolved');sent.push('resolved:'+r.key);}catch{/* resolution notice is best effort */}continue;}
   if(r.state==='acknowledged')continue;
   const age=now.getTime()-new Date(r.first_seen).getTime(),last=r.notified_at?now.getTime()-new Date(r.notified_at).getTime():Infinity;
   const due=r.notified_at?last>=repeatMs():(r.severity==='critical'||age>=warnAfterMs());
   if(due)try{await notify({key:r.key,severity:r.severity,title:r.title,detail:r.detail,since:new Date(r.first_seen)},r.notified_at?'reminder':'opened');await pool.query('UPDATE ops_alerts SET notified_at=$2,notify_count=notify_count+1 WHERE key=$1',[r.key,now]);sent.push((r.notified_at?'reminder:':'opened:')+r.key);}catch{/* retried on the next evaluation */}
  }
  return {failing:failing.length,sent};
 });
}
// Runs on every web node once a minute; the shared throttle lets only the first node in each window do the work (it also covers a dead worker).
export function startAlertLoop(){
 if(process.env.ALERTS_ENABLED==='false')return;
 setInterval(()=>{hit('alert-run',55).then(n=>n===1?runAlerting():null).catch(()=>{});},60000).unref();
}
export const listAlerts=()=>withSystem(async()=>(await pool.query("SELECT key,severity,title,detail,state,first_seen,notified_at FROM ops_alerts WHERE state IN ('open','acknowledged') ORDER BY (severity='critical') DESC,first_seen")).rows);
export async function acknowledgeAlert(user:string,key:string){
 const op=await pool.query('SELECT 1 FROM platform_operators WHERE user_id=$1',[user]);if(!op.rowCount)throw Error('forbidden');
 const r=await withSystem(()=>pool.query("UPDATE ops_alerts SET state='acknowledged',acknowledged_by=$1,acknowledged_at=now() WHERE key=$2 AND state='open' RETURNING 1",[user,key]));if(!r.rowCount)throw Error('alert_not_found');
}
