import assert from 'node:assert/strict';
import {pool,migrate} from '../packages/db/connection.ts';
import {collectFacts,runConfigChecks} from '../packages/db/config-check.ts';
await migrate();
const f=await collectFacts({COOKIE_SECURE:'true'});
assert.equal(typeof f.staffTotal,'number');assert.ok(f.staffWithoutTwoFactor<=f.staffTotal);assert.ok(f.workerHeartbeatAgeSeconds===null||f.workerHeartbeatAgeSeconds>=0);assert.ok(f.lastBackupOk===null||typeof f.lastBackupOk==='boolean');
const checks=await runConfigChecks();assert.ok(checks.length>=10);assert.ok(checks.every(c=>['critical','warning','info','ok'].includes(c.severity)&&c.key&&c.title));
const text=JSON.stringify(checks);for(const name of ['AUTH_ENCRYPTION_KEY','BOOTSTRAP_PASSWORD','STRIPE_TEST_SECRET_KEY','PG_SYSTEM_PASSWORD']){const v=process.env[name];if(v&&v.length>8)assert.ok(!text.includes(v),'no secret value in the output: '+name);}
console.log('Configuration check reads real facts and never prints secrets');
await pool.end();
