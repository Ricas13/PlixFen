// "Is this installation set up safely?" A pure function over the settings (as booleans / short facts, never the secret values) and a few database facts.
export type Severity='critical'|'warning'|'info'|'ok';
export type ConfigFacts={
 env:Record<string,string|undefined>;rowLevelSecurity:boolean;staffWithoutTwoFactor:number;staffTotal:number;workerHeartbeatAgeSeconds:number|null;
 lastBackupOk:boolean|null;lastBackupAgeHours:number|null;openCriticalAlerts:number;migrationsPending:boolean;
};
export type ConfigCheck={key:string;severity:Severity;title:string;detail:string};
const on=(v:string|undefined)=>v==='true';
const hex64=(v:string|undefined)=>/^[a-f0-9]{64}$/i.test(v??'');
export function configChecks(f:ConfigFacts):ConfigCheck[]{
 const e=f.env,out:ConfigCheck[]=[];const add=(key:string,severity:Severity,title:string,detail:string)=>out.push({key,severity,title,detail});
 if(!f.rowLevelSecurity)add('rls','critical','Tenant isolation is not enforced by the database','The server is running with one all-powerful database role. Use the hardened stack (compose.secure.yaml) so each customer organisation is separated by the database itself.');
 else add('rls','ok','Tenant isolation is enforced by the database','');
 if(!on(e.COOKIE_SECURE))add('cookie_secure','critical','Sign-in cookies can travel over plain http','Set COOKIE_SECURE=true and serve the site only over https.');else add('cookie_secure','ok','Sign-in cookies are https-only','');
 if(!/^https:\/\//.test(e.PUBLIC_ORIGIN??''))add('public_origin','warning','The public address is not an https address','Set PUBLIC_ORIGIN to your https address. Payment return links, activation and password-reset emails use it.');else add('public_origin','ok','Public address is https','');
 if(!hex64(e.AUTH_ENCRYPTION_KEY))add('auth_key','critical','The encryption key for sign-in secrets is missing or too weak','Set AUTH_ENCRYPTION_KEY to 64 hexadecimal characters (32 random bytes). Two-factor secrets and mail passwords are encrypted with it.');else add('auth_key','ok','Encryption key is set','');
 if(!hex64(e.MEDIA_ENCRYPTION_KEY))add('media_key','warning','The encryption key for media-server credentials is missing or too weak','Set MEDIA_ENCRYPTION_KEY to 64 hexadecimal characters. Media server API keys are encrypted with it.');else add('media_key','ok','Media-server key is set','');
 if(!on(e.REQUIRE_PRIVILEGED_MFA))add('mfa','warning','Two-factor sign-in is not required for staff','Set REQUIRE_PRIVILEGED_MFA=true so administrators and resellers must use an authenticator app.');else add('mfa','ok','Two-factor is required for staff','');
 if(f.staffTotal>0&&f.staffWithoutTwoFactor>0)add('mfa_users','warning',f.staffWithoutTwoFactor+' of '+f.staffTotal+' staff account(s) have no two-factor sign-in','Ask them to set it up under Security.');
 if(!(e.SMTP_HOST&&e.SMTP_FROM))add('smtp','warning','The platform cannot send email','Set SMTP_HOST, SMTP_FROM (and SMTP_USER / SMTP_PASSWORD). Password resets, activation links and alerts need it. Sellers can still add their own mail server.');else add('smtp','ok','Platform email is configured','');
 if(!on(e.ENABLE_PASSWORD_RESET))add('password_reset','info','Password reset by email is off','Customers who forget their password need an administrator to send a new activation link.');
 if(!(e.ALERT_WEBHOOK_URL||e.ALERT_EMAIL_TO))add('alerting','warning','Nobody is told when something breaks','Set ALERT_WEBHOOK_URL (Slack, Discord, Teams) and/or ALERT_EMAIL_TO so failed backups, a stopped worker or failing jobs reach you.');else add('alerting','ok','Alerts are delivered','');
 if(f.workerHeartbeatAgeSeconds===null)add('worker','warning','The background worker has never reported in','Renewals, emails and provisioning run in the worker. Start it (the worker service).');
 else if(f.workerHeartbeatAgeSeconds>300)add('worker','critical','The background worker has stopped','No heartbeat for '+Math.round(f.workerHeartbeatAgeSeconds/60)+' minutes.');else add('worker','ok','The background worker is running','');
 if(f.lastBackupOk===null)add('backup','warning','No backup has ever been reported','Run scripts/backup-offsite.sh and schedule it (see docs/OPERATIONS.md). Without a backup a lost disk is a lost business.');
 else if(f.lastBackupOk===false)add('backup','critical','The last backup failed','Check the backup job and run it again.');
 else if((f.lastBackupAgeHours??0)>30)add('backup','warning','The last good backup is more than a day old','Check the backup schedule.');else add('backup','ok','Backups are running','');
 if(!on(e.ALERT_REQUIRE_BACKUPS)&&f.lastBackupOk===null)add('backup_alert','info','Missing backups will not raise an alert','Set ALERT_REQUIRE_BACKUPS=true once backups are scheduled.');
 if(f.openCriticalAlerts>0)add('alerts','critical',f.openCriticalAlerts+' critical alert(s) are open','See the platform page.');
 if(f.migrationsPending)add('migrations','critical','Database migrations are pending','Run the migration service before starting the app.');
 if(!on(e.REQUIRE_EMAIL_VERIFICATION))add('email_verification','info','Customers can buy before confirming their email','This keeps purchasing frictionless. Set REQUIRE_EMAIL_VERIFICATION=true if you want proof of a working email first.');
 if(on(e.LOG_ERROR_DETAIL))add('log_detail','warning','Detailed error logging is on','LOG_ERROR_DETAIL=true can write sensitive text to logs. Turn it off in production.');
 if(!e.METRICS_TOKEN)add('metrics','info','The metrics page has no access token','Set METRICS_TOKEN so only your monitoring can read /metrics.');
 if(e.BOOTSTRAP_PASSWORD)add('bootstrap','warning','A bootstrap password is still in the settings','Remove BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD after the first sign-in.');
 // Live payments and providers are not part of this version at all; say so plainly rather than let anyone assume.
 add('live_payments','info','Payments run in test mode only','Live card payments are not enabled in this version. Stripe and PayPal work against their test (sandbox) environments.');
 return out;
}
const order:Record<Severity,number>={critical:0,warning:1,info:2,ok:3};
export const sortChecks=(c:ConfigCheck[])=>[...c].sort((a,b)=>order[a.severity]-order[b.severity]||a.key.localeCompare(b.key));
export const summary=(c:ConfigCheck[])=>({critical:c.filter(x=>x.severity==='critical').length,warning:c.filter(x=>x.severity==='warning').length,info:c.filter(x=>x.severity==='info').length,ok:c.filter(x=>x.severity==='ok').length});
