import assert from 'node:assert/strict';
const base='http://127.0.0.1:3000',token=process.env.METRICS_TOKEN??'ci-only-metrics-token-1234567890';
assert.equal((await fetch(base+'/metrics')).status,404,'metrics hidden without token');
assert.equal((await fetch(base+'/metrics',{headers:{Authorization:'Bearer wrong-token-wrong-token-1234'}})).status,404);
const r=await fetch(base+'/metrics',{headers:{Authorization:'Bearer '+token}});assert.equal(r.status,200);const t=await r.text();
for(const m of ['plixfen_database_up 1','plixfen_provider_jobs','plixfen_recurring_past_due','plixfen_reconciliation_open_findings','plixfen_wholesale_refund_cases_open'])assert.ok(t.includes(m),m);
assert.ok(!/@|password|secret/i.test(t.replace(/plixfen_[a-z_]+/g,'')),'no sensitive data in metrics');
console.log('Metrics endpoint authorisation and content verified');
