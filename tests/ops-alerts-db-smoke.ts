import assert from 'node:assert/strict';
import {pool,migrate} from '../packages/db/connection.ts';
import {runAlerting,evaluateChecks,listAlerts,acknowledgeAlert,type Check,type Notify} from '../packages/db/ops-alerts.ts';
import {randomUUID} from 'node:crypto';
await migrate();
const q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const log:string[]=[];const notify:Notify=async(a,k)=>{log.push(k+':'+a.key);};
const T0=new Date('2026-01-01T10:00:00Z'),at=(min:number)=>new Date(T0.getTime()+min*60000);
let checks:Check[]=[];const run=(min:number,n:Notify=notify)=>runAlerting({checks:async()=>checks,notify:n,now:at(min)});
const warn:Check={key:'t_warn',severity:'warning',title:'Warn',detail:'w'},crit:Check={key:'t_crit',severity:'critical',title:'Crit',detail:'c'};
let orgX:string|null=null;
try{
 await q("DELETE FROM ops_alerts WHERE key LIKE 't\\_%'");
 // Critical alerts notify at once; warnings only after they have persisted for ALERT_WARNING_AFTER_MIN (10 by default).
 checks=[warn,crit];await run(0);assert.deepEqual(log,['opened:t_crit']);
 await run(5);assert.deepEqual(log,['opened:t_crit'],'warning is not yet old enough');await run(11);assert.deepEqual(log,['opened:t_crit','opened:t_warn']);
 // No repeat inside the reminder interval; a reminder after it.
 await run(60);assert.equal(log.length,2);await run(11+6*60+1);assert.ok(log.includes('reminder:t_crit')&&log.includes('reminder:t_warn'));
 // Acknowledging stops reminders without hiding the alert.
 const op=randomUUID();await q('INSERT INTO users(id,email) VALUES($1,$2)',[op,op+'@e.test']);await q('INSERT INTO platform_operators(user_id) VALUES($1)',[op]);
 await assert.rejects(acknowledgeAlert(randomUUID(),'t_crit'),/forbidden/);await acknowledgeAlert(op,'t_crit');await assert.rejects(acknowledgeAlert(op,'t_crit'),/alert_not_found/);
 const before=log.length;await run(11+13*60);assert.ok(!log.slice(before).includes('reminder:t_crit'),'acknowledged alerts are not repeated');
 assert.deepEqual((await listAlerts()).filter(a=>a.key.startsWith('t_')).map(a=>[a.key,a.state]).sort(),[['t_crit','acknowledged'],['t_warn','open']]);
 // Resolution is announced once, only for alerts that had been announced; a later failure is a fresh alert.
 checks=[warn];log.length=0;await run(900);assert.deepEqual(log,['resolved:t_crit']);checks=[];await run(901);assert.deepEqual(log,['resolved:t_crit','resolved:t_warn']);await run(902);assert.equal(log.length,2,'nothing more once resolved');
 checks=[crit];log.length=0;await run(1000);assert.deepEqual(log,['opened:t_crit'],'a recurrence notifies again');
 // A warning that cleared before it was ever announced resolves silently.
 checks=[];await run(1050);checks=[{...warn,key:'t_quiet'}];log.length=0;await run(1100);checks=[];await run(1103);assert.deepEqual(log,[]);
 // A failing notifier never loses the alert; it is retried on the next evaluation.
 checks=[{...crit,key:'t_retry'}];const flaky:Notify=async()=>{throw Error('down');};await run(1200,flaky);log.length=0;await run(1201);assert.deepEqual(log,['opened:t_retry']);
 // Real checks: a failed provisioning job and a failed custom domain show up; nothing secret is in the detail.
 const o=randomUUID(),s=randomUUID();orgX=o;await q('INSERT INTO organisations VALUES($1,$2)',[o,'Al']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);
 await q("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload,state,last_error) VALUES($1,$2,$3,'k','x','{}','failed','boom secret')",[o,s,randomUUID()]);
 await q("INSERT INTO custom_domains(organisation_id,seller_id,id,hostname,token,state) VALUES($1,$2,$3,$4,$5,'failed')",[o,s,randomUUID(),'al-'+randomUUID().slice(0,8)+'.example.com','plixfen-verify='+'a'.repeat(32)]);
 const real=await evaluateChecks();const keys=real.map(c=>c.key);assert.ok(keys.includes('failed_jobs')&&keys.includes('domains_failed'));assert.ok(!JSON.stringify(real).includes('boom secret'));
 console.log('Alerting: critical at once, warnings after a delay, reminders, acknowledge, resolve, recurrence, retry and real checks verified');
}finally{await q("DELETE FROM ops_alerts WHERE key LIKE 't\\_%'");if(orgX){await q('DELETE FROM provider_jobs WHERE organisation_id=$1',[orgX]);await q('DELETE FROM custom_domains WHERE organisation_id=$1',[orgX]);}await pool.end();}
