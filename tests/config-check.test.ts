import test from 'node:test';
import assert from 'node:assert/strict';
import {configChecks,sortChecks,summary,type ConfigFacts} from '../packages/domain/config-check.ts';
const key='a'.repeat(64);
const good:ConfigFacts={env:{COOKIE_SECURE:'true',PUBLIC_ORIGIN:'https://plix.example',AUTH_ENCRYPTION_KEY:key,MEDIA_ENCRYPTION_KEY:key,REQUIRE_PRIVILEGED_MFA:'true',SMTP_HOST:'smtp.example',SMTP_FROM:'a@b.example',ALERT_WEBHOOK_URL:'https://hooks.example/x',ENABLE_PASSWORD_RESET:'true',REQUIRE_EMAIL_VERIFICATION:'true',METRICS_TOKEN:'t'},rowLevelSecurity:true,staffTotal:3,staffWithoutTwoFactor:0,workerHeartbeatAgeSeconds:20,lastBackupOk:true,lastBackupAgeHours:3,openCriticalAlerts:0,migrationsPending:false};
const by=(c:ReturnType<typeof configChecks>,k:string)=>c.find(x=>x.key===k);
test('a well configured installation has nothing critical or to fix, only the standing test-mode note',()=>{
 const c=configChecks(good);const s=summary(c);assert.equal(s.critical,0);assert.equal(s.warning,0);assert.deepEqual(c.filter(x=>x.severity==='info').map(x=>x.key),['live_payments']);
});
test('each weak setting is called out with what to do',()=>{
 const bad=configChecks({...good,env:{},rowLevelSecurity:false,staffWithoutTwoFactor:2,workerHeartbeatAgeSeconds:900,lastBackupOk:false,openCriticalAlerts:2,migrationsPending:true});
 for(const k of ['rls','cookie_secure','auth_key','worker','backup','alerts','migrations'])assert.equal(by(bad,k)!.severity,'critical',k);
 for(const k of ['public_origin','media_key','mfa','mfa_users','smtp','alerting'])assert.equal(by(bad,k)!.severity,'warning',k);
 assert.ok(bad.every(x=>x.severity==='ok'||x.detail.length>10),'every problem explains the fix');
});
test('the weak-key and bootstrap checks look at the value shape without printing it',()=>{
 for(const weak of ['short','z'.repeat(64),'a'.repeat(63)])assert.equal(by(configChecks({...good,env:{...good.env,AUTH_ENCRYPTION_KEY:weak}}),'auth_key')!.severity,'critical',weak);
 const c=configChecks({...good,env:{...good.env,BOOTSTRAP_PASSWORD:'super-secret-value',LOG_ERROR_DETAIL:'true'}});assert.equal(by(c,'bootstrap')!.severity,'warning');assert.equal(by(c,'log_detail')!.severity,'warning');
 assert.ok(!JSON.stringify(c).includes('super-secret-value')&&!JSON.stringify(configChecks({...good,env:{...good.env,AUTH_ENCRYPTION_KEY:'a'.repeat(64)}})).includes('a'.repeat(64)),'no secret value ever appears in the output');
});
test('backups: never reported, failed and stale are different problems; sorted worst first',()=>{
 assert.match(by(configChecks({...good,lastBackupOk:null}),'backup')!.title,/never been reported|No backup/);assert.equal(by(configChecks({...good,lastBackupOk:true,lastBackupAgeHours:40}),'backup')!.severity,'warning');
 const sorted=sortChecks(configChecks({...good,env:{},rowLevelSecurity:false}));assert.equal(sorted[0]!.severity,'critical');assert.equal(sorted.at(-1)!.severity,'ok');
});
