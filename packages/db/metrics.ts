import {pool} from './connection.ts';
// Prometheus text exposition. Cross-tenant aggregates only; no customer data or identifiers.
export async function renderMetrics(){
 const lines:string[]=[];const gauge=(name:string,help:string,rows:{labels?:Record<string,string>;value:number}[])=>{lines.push('# HELP '+name+' '+help,'# TYPE '+name+' gauge');for(const r of rows)lines.push(name+(r.labels?'{'+Object.entries(r.labels).map(([k,v])=>k+'="'+v.replace(/[\\"\n]/g,'')+'"').join(',')+'}':'')+' '+r.value);};
 const one=async(sql:string)=>Number((await pool.query(sql)).rows[0]?.n??0);
 gauge('plixfen_database_up','1 when the database answers queries',[{value:1}]);
 const hb=await pool.query("SELECT extract(epoch FROM now()-last_seen_at) AS age FROM worker_heartbeats WHERE worker_name='operations'");
 gauge('plixfen_worker_heartbeat_age_seconds','Seconds since the operations worker last reported (absent when never seen)',hb.rowCount?[{value:Math.round(Number(hb.rows[0].age))}]:[]);
 const jobs=await pool.query('SELECT state,count(*)::int AS n FROM provider_jobs GROUP BY state');gauge('plixfen_provider_jobs','Provider jobs by state',jobs.rows.map(r=>({labels:{state:r.state},value:r.n})));
 const out=await pool.query('SELECT state,count(*)::int AS n FROM notification_outbox GROUP BY state');gauge('plixfen_notification_outbox','Notification outbox rows by state',out.rows.map(r=>({labels:{state:r.state},value:r.n})));
 const subs=await pool.query('SELECT state,count(*)::int AS n FROM commercial_subscriptions GROUP BY state');gauge('plixfen_subscriptions','Subscriptions by state',subs.rows.map(r=>({labels:{state:r.state},value:r.n})));
 gauge('plixfen_recurring_past_due','Recurring contracts currently past due',[{value:await one("SELECT count(*)::int AS n FROM recurring_contracts WHERE status='past_due'")}]);
 gauge('plixfen_reconciliation_open_findings','Open payment reconciliation findings',[{value:await one("SELECT count(*)::int AS n FROM reconciliation_findings WHERE state='open'")}]);
 gauge('plixfen_wholesale_refund_cases_open','Open wholesale refund cases',[{value:await one("SELECT count(*)::int AS n FROM wholesale_refund_cases WHERE state='open'")}]);
 gauge('plixfen_reconciliation_last_success_age_seconds','Seconds since the last completed reconciliation run',await (async()=>{const r=await pool.query("SELECT extract(epoch FROM now()-max(finished_at)) AS age FROM reconciliation_runs WHERE state='completed'");return r.rows[0]?.age==null?[]:[{value:Math.round(Number(r.rows[0].age))}];})());
 const bk=await pool.query("SELECT extract(epoch FROM now()-max(finished_at) FILTER (WHERE ok)) AS age,(SELECT ok FROM backup_reports ORDER BY finished_at DESC LIMIT 1) AS last_ok FROM backup_reports");
 gauge('plixfen_backup_last_success_age_seconds','Seconds since the last verified offsite backup (absent when none reported)',bk.rows[0]?.age==null?[]:[{value:Math.round(Number(bk.rows[0].age))}]);
 gauge('plixfen_backup_last_run_ok','1 when the most recent backup run succeeded, 0 when it failed (absent when none reported)',bk.rows[0]?.last_ok==null?[]:[{value:bk.rows[0].last_ok?1:0}]);
 const al=await pool.query("SELECT severity,count(*)::int AS n FROM ops_alerts WHERE state IN ('open','acknowledged') GROUP BY severity");gauge('plixfen_alerts_open','Open built-in alerts by severity',al.rows.map(r=>({labels:{severity:r.severity},value:Number(r.n)})));
 return lines.join('\n')+'\n';
}
