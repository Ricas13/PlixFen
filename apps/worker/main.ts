import {pushRecurringPlanChanges} from '../../packages/db/recurring.ts';
import {repriceMembershipContracts} from '../../packages/db/wholesale-recurring.ts';
import {runDunning} from '../../packages/db/platform-invoicing.ts';
import {queueLifecycleNotices,deliverCustomerEmails} from '../../packages/db/inbox.ts';
import {scanWebhookEvents,deliverWebhooks} from '../../packages/db/developer.ts';
import {processReferrals} from '../../packages/db/referrals.ts';
import {processBroadcasts} from '../../packages/db/broadcasts.ts';
import {reconcileAllMerchants} from '../../packages/db/reconciliation.ts';
import {reconcileOpenPayPalContracts} from '../../packages/db/paypal-recurring.ts';
import {refreshSeerrAccounts,enforceSeerrEntitlements} from '../../packages/db/seerr.ts';
import {checkKeyFingerprints} from '../../packages/db/key-fingerprint.ts';
import {prune as pruneRateLimits} from '../../packages/db/rate-limit.ts';
import {recheckDomains} from '../../packages/db/custom-domains.ts';
import {generateClosedPlatformStatements} from '../../packages/db/platform-billing.ts';
import {queuePaymentNotices,processNotifications} from '../../packages/db/notifications.ts';
import {processSandboxMigration} from '../../packages/db/migration-execution.ts';
import {deliverPasswordResets} from '../../packages/db/password-reset.ts';
import {expireUnlaunchedFundedCheckouts} from '../../packages/db/checkout-funding.ts';
import {snapshotPlatformUsage} from '../../packages/db/platform.ts';
import {pool,migrate} from '../../packages/db/connection.ts';
import {refreshServer} from '../../packages/db/media.ts';
import {reconcileSandboxSilo,dueForReconcile} from '../../packages/db/sandbox-delivery.ts';
import {finalizeCreditHold} from '../../packages/db/credit-holds.ts';
import {claimJob,finishJob} from '../../packages/db/jobs.ts';
await migrate();
await checkKeyFingerprints();
let stopping=false;
process.on('SIGTERM',()=>{stopping=true;});process.on('SIGINT',()=>{stopping=true;});
// Isolate optional/auxiliary jobs so one failure never blocks expiry, provisioning or other core steps.
async function guarded(name:string,fn:()=>Promise<unknown>){try{await fn();}catch{console.warn('Worker step failed and will be retried: '+name);}}
async function sweep(){
 const lock=await pool.connect();try{
 const acquired=await lock.query('SELECT pg_try_advisory_lock(183761444) AS acquired');if(!acquired.rows[0].acquired)return;
 await pool.query("INSERT INTO worker_heartbeats VALUES('operations',now(),'running') ON CONFLICT(worker_name) DO UPDATE SET last_seen_at=now(),status='running'");
 await pool.query('DELETE FROM web_sessions WHERE expires_at<=now()');
 await guarded('rate-limit-prune',()=>pruneRateLimits());
 await pool.query('DELETE FROM stripe_connect_states WHERE expires_at<=now()');
 await guarded('password-resets',()=>deliverPasswordResets());
 await guarded('staff-notices',async()=>{await queuePaymentNotices();await processNotifications();});
 await guarded('seerr-accounts',()=>refreshSeerrAccounts());
 await guarded('seerr-enforcement',()=>enforceSeerrEntitlements());
 await guarded('custom-domains',()=>recheckDomains());
 await guarded('paypal-reconciliation',()=>reconcileOpenPayPalContracts());
 await guarded('platform-dunning',()=>runDunning());
 if(process.env.ENABLE_STRIPE_TEST_CHECKOUT==='true'&&process.env.STRIPE_TEST_SECRET_KEY)await guarded('recurring-plan-changes',()=>pushRecurringPlanChanges(process.env.STRIPE_TEST_SECRET_KEY!));
 if(process.env.ENABLE_STRIPE_TEST_CHECKOUT==='true'&&process.env.STRIPE_TEST_SECRET_KEY)await guarded('membership-repricing',()=>repriceMembershipContracts(process.env.STRIPE_TEST_SECRET_KEY!));
 await guarded('referrals',()=>processReferrals());
 await guarded('lifecycle-notices',()=>queueLifecycleNotices());await guarded('customer-email',()=>deliverCustomerEmails());await guarded('broadcasts',()=>processBroadcasts());await guarded('webhook-events',()=>scanWebhookEvents());await guarded('webhook-delivery',()=>deliverWebhooks());
 await guarded('financial-reconciliation',()=>reconcileAllMerchants({stripeKey:process.env.STRIPE_TEST_SECRET_KEY||undefined}));
 await pool.query("UPDATE media_servers m SET stream_limit_verified=false FROM sandbox_capability_attestations a WHERE (m.organisation_id,m.id)=(a.organisation_id,a.server_id) AND a.expires_at<=now() AND m.stream_limit_verified");
 await pool.query('DELETE FROM user_totp_setup WHERE expires_at<=now()');
 await pool.query("UPDATE commercial_subscriptions SET state='expired' WHERE state IN ('paid','trial') AND period_end<=now()");
 await guarded('platform-usage',()=>snapshotPlatformUsage());
 await guarded('platform-statements',()=>generateClosedPlatformStatements());
 await guarded('expired-checkouts',()=>expireUnlaunchedFundedCheckouts());
 await pool.query("UPDATE provider_jobs SET state='failed',lease_token=NULL,lease_until=NULL,last_error='attempts_exhausted' WHERE state='running' AND attempts>=8 AND lease_until<=now()");
 const expired=await pool.query("SELECT organisation_id,seller_id,operation_key FROM credit_holds WHERE state='reserved' AND expires_at<=now() ORDER BY expires_at LIMIT 100");
 for(const row of expired.rows)try{await finalizeCreditHold({organisationId:row.organisation_id,sellerId:row.seller_id},row.operation_key,'release');}catch{console.warn('Credit hold release needs review');}
 const servers=await pool.query("SELECT organisation_id,id FROM media_servers WHERE encrypted_api_key IS NOT NULL AND (last_discovery_attempt_at IS NULL OR last_discovery_attempt_at<now()-interval '1 hour') ORDER BY last_discovery_attempt_at NULLS FIRST LIMIT 3");
 for(const server of servers.rows){await pool.query('UPDATE media_servers SET last_discovery_attempt_at=now() WHERE organisation_id=$1 AND id=$2',[server.organisation_id,server.id]);try{await refreshServer({organisationId:server.organisation_id,userId:null},server.id);}catch{console.warn('Provider discovery needs review');}}
 await guarded('migrations',()=>processSandboxMigration());
 // New payments, grants and disputes queue a job. Work through what is waiting (up to a minute's worth) so ten people buying at once are not served one every 15 seconds.
 const until=Date.now()+60000;for(let n=0;n<50&&Date.now()<until&&!stopping;n++){const job=await claimJob('sandbox_reconcile');if(!job)break;try{const result=await reconcileSandboxSilo(job.organisation_id,job.seller_id,job.payload.subscriptionId);if(result.state==='needs_review')await finishJob(job.lease_token,false,'provider_needs_review');else await finishJob(job.lease_token,true);}catch{await finishJob(job.lease_token,false,'desired_access_failed');}}
 // Recompute desired policy after temporary overrides or membership expiry.
 // Never treat this as external provisioning or successful suspension.
 const due={rows:await dueForReconcile(100)};
 for(const row of due.rows)try{await reconcileSandboxSilo(row.organisation_id,row.seller_id,row.id);}catch{console.warn('Desired-access reconciliation needs review');}
 await pool.query("UPDATE worker_heartbeats SET last_seen_at=now(),status='idle' WHERE worker_name='operations'");
 }finally{await lock.query('SELECT pg_advisory_unlock(183761444)').catch(()=>{});lock.release();}
}
while(!stopping){try{await sweep();}catch{console.error('Operations sweep failed');}if(!stopping)await new Promise(resolve=>setTimeout(resolve,15000));}
await pool.end();
