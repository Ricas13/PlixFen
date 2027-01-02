import assert from 'node:assert/strict';
import {removeOrganisations} from './support/organisations.ts';
import {randomUUID} from 'node:crypto';
process.env.ENABLE_PROVIDER_SANDBOX='true';process.env.ENABLE_SEERR_SANDBOX='true';process.env.MEDIA_ENCRYPTION_KEY='b'.repeat(64);
const seerrOrigin='https://seerr-'+randomUUID().replaceAll('-','').slice(0,12)+'.example.test';process.env.SEERR_ALLOWED_ORIGINS=seerrOrigin;
const {pool,migrate}=await import('../packages/db/connection.ts');
const {processSandboxMigration,rollbackSandboxMigration}=await import('../packages/db/migration-execution.ts');
const {enforceSeerrEntitlements}=await import('../packages/db/seerr.ts');const {encryptCredential}=await import('../packages/domain/media-discovery.ts');
const {queueLifecycleNotices,deliverCustomerEmails}=await import('../packages/db/inbox.ts');const inv=await import('../packages/db/platform-invoicing.ts');
const {generateClosedPlatformStatements}=await import('../packages/db/platform-billing.ts');const {reconcileMerchant}=await import('../packages/db/reconciliation.ts');
const {mkTenant}=await import('./support/tenant.ts');const {sections}=await import('./support/sections.ts');
// Day-to-day running: server moves, request limits, notices, platform invoices and reconciliation. Every section fails on the code before this change.
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a),hex=()=>R().replaceAll('-','');
const S=sections(),A=await mkTenant(q),op=R();
const subscribe=async(state='paid',end="interval '20 days'",customer=A.customer,version=A.version,server=A.server,provider='silo')=>{const id=R();await q(`INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()-interval '9 days',now()+${end},600,'GBP')`,[A.org,A.seller,id,customer,version,provider,server,state]);return id;};
const listing=(data:unknown[]):typeof fetch=>async()=>Response.json({data,has_more:false});
try{
 await q('INSERT INTO users(id,email) VALUES($1,$2)',[op,op+'@fx.test']);await q('INSERT INTO platform_operators(user_id) VALUES($1)',[op]);
 await S.run('1 a server move that never started can be cancelled, and an uncertain one can be closed after checking',async()=>{
  const dst=R();await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only,customer_url) VALUES($1,$2,'silo','Dubai',true,true,now(),100,true,'https://m2.example.test')",[A.org,dst]);
  const move=async(state:string)=>{const sub=await subscribe(),batch=R(),id=R();await q("INSERT INTO migration_batches(organisation_id,seller_id,id,source_id,destination_id,provider,state) VALUES($1,$2,$3,$4,$5,'silo','approved')",[A.org,A.seller,batch,A.server,dst]);
   await q("INSERT INTO migration_preview_targets(organisation_id,batch_seller_id,batch_id,subscription_seller_id,subscription_id,state,reason,policy) VALUES($1,$2,$3,$2,$4,'eligible','ok','{}')",[A.org,A.seller,batch,sub]);
   await q("INSERT INTO migration_executions(id,organisation_id,batch_seller_id,batch_id,seller_id,subscription_id,customer_id,source_id,destination_id,source_external_id,password_box,state,created_at) VALUES($1,$2,$3,$4,$3,$5,$6,$7,$8,'7','x',$9,now()-interval '9 years')",[id,A.org,A.seller,batch,sub,A.customer,A.server,dst,state]);return id;};
  const stateOf=async(id:string)=>(await q('SELECT state FROM migration_executions WHERE id=$1',[id])).rows[0].state;const none:typeof fetch=async()=>{throw Error('the provider must not be called');};
  const a=await move('queued');assert.equal(await processSandboxMigration(none),'needs_review');assert.equal(await stateOf(a),'needs_review');await rollbackSandboxMigration(A.actor,a,none);assert.equal(await stateOf(a),'rolled_back');
  const b=await move('creating');assert.equal(await processSandboxMigration(none),'needs_review');await assert.rejects(rollbackSandboxMigration(A.actor,b,none),/migration_requires_review/,'an account may exist there');
  await rollbackSandboxMigration(A.actor,b,none,true);assert.equal(await stateOf(b),'rolled_back');
 });
 await S.run('2 ended customers without a request account do not block everyone behind them',async()=>{
  const server=R(),plan=R(),version=R();await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only) VALUES($1,$2,'jellyfin','J',true,true,now(),50,true)",[A.org,server]);
  await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[A.org,A.seller,plan]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,'J','jellyfin',500,'GBP',30,2,'one_time')",[A.org,A.seller,plan,version]);
  await q('INSERT INTO seerr_instances(organisation_id,server_id,base_url,credential_box,enabled,enforce) VALUES($1,$2,$3,$4,true,true)',[A.org,server,seerrOrigin,encryptCredential('k',process.env.MEDIA_ENCRYPTION_KEY!,'seerr:'+A.org+':'+server)]);
  const account=async(state:string,end:string,obs:string,seerr:number|null)=>{const cust=await A.extraCustomer(R()+'@fx.test'),sub=await subscribe(state,end,cust,version,server,'jellyfin'),ext=hex();
   await q("INSERT INTO sandbox_assignments(organisation_id,seller_id,subscription_id,server_id,username,external_user_id,state) VALUES($1,$2,$3,$4,$5,$6,'verified')",[A.org,A.seller,sub,server,'plixfen_'+hex(),ext]);
   await q('INSERT INTO seerr_account_observations(organisation_id,seller_id,subscription_id,server_id,external_user_id,instance_revision,state,seerr_user_id,permissions) VALUES($1,$2,$3,$4,$5,1,$6,$7,0)',[A.org,A.seller,sub,server,ext,obs,seerr]);return sub;};
  for(let i=0;i<12;i++)await account('expired',"interval '-1 day'",'missing',null);const good=await account('paid',"interval '20 days'",'linked',7);
  const mem={perm:0,main:{} as Record<string,unknown>};const seerr:typeof fetch=async(u,i)=>{const p=new URL(String(u)).pathname;if(p.endsWith('/permissions')){if(i?.method==='POST')mem.perm=JSON.parse(String(i.body)).permissions;return Response.json({permissions:mem.perm});}if(p.endsWith('/main')){if(i?.method==='POST')Object.assign(mem.main,JSON.parse(String(i.body)));return Response.json(mem.main);}return new Response('x',{status:404});};
  // Make the paying customer last in the queue, then let the worker go round a few times.
  await q("UPDATE seerr_account_observations SET enforced_at=now()-interval '1 hour' WHERE subscription_id=$1",[good]);for(let i=0;i<4;i++)await enforceSeerrEntitlements(seerr);
  assert.equal(mem.perm,32,'the paying customer was reached');
  await q("UPDATE seerr_instances SET credential_box='broken' WHERE server_id=$1",[server]);await q('UPDATE seerr_account_observations SET enforced_at=NULL WHERE organisation_id=$1',[A.org]);await enforceSeerrEntitlements(seerr);
 });
 await S.run('3 the low credit warning is in credits, not thousandths',async()=>{
  const reseller=R();await q("INSERT INTO sellers VALUES($1,$2,'reseller')",[A.org,reseller]);await q("INSERT INTO reseller_profiles(organisation_id,seller_id,name) VALUES($1,$2,'R')",[A.org,reseller]);await q("INSERT INTO reseller_agreements(organisation_id,seller_id,mode,status) VALUES($1,$2,'credits','active')",[A.org,reseller]);await q('INSERT INTO credit_wallets(organisation_id,seller_id,balance_units) VALUES($1,$2,20001)',[A.org,reseller]);
  const notices=async()=>(await q("SELECT 1 FROM inbox_notifications WHERE seller_id=$1 AND kind='low_credit'",[reseller])).rowCount;
  await queueLifecycleNotices(false);assert.equal(await notices(),0,'20.001 credits is enough');await q('UPDATE credit_wallets SET balance_units=19500 WHERE seller_id=$1',[reseller]);await queueLifecycleNotices(false);assert.equal(await notices(),1,'19.5 credits is below the default of 20');
 });
 await S.run('4 a mail that certainly was not sent is tried again; one that may have been is not',async()=>{
  await q("UPDATE inbox_notifications SET email_state='none' WHERE email_state='queued'");const put=async()=>{const id=R();await q("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,customer_id,kind,message,event_key,email_state) VALUES($1,$2,$3,'customer',$4,'expiring','m',$5,'queued')",[A.org,A.seller,id,A.customer,id]);return id;};
  const st=async(id:string)=>(await q('SELECT email_state FROM inbox_notifications WHERE id=$1',[id])).rows[0].email_state;const fail=(p:object)=>async()=>{throw Object.assign(Error('smtp'),p);};
  const a=await put();let sent=0;await deliverCustomerEmails(fail({code:'ESOCKET',syscall:'connect'}));assert.equal(await st(a),'queued');await deliverCustomerEmails(async()=>{sent++;});assert.equal(sent,0,'not straight away');
  await q('UPDATE inbox_notifications SET email_lease_until=now() WHERE id=$1',[a]);await deliverCustomerEmails(async()=>{sent++;});assert.equal(sent,1);assert.equal(await st(a),'sent');
  const b=await put();await deliverCustomerEmails(fail({code:'ECONNECTION',command:'CONN'}));assert.equal(await st(b),'needs_review','the connection dropped at an unknown point');
  const c=await put();await q("UPDATE inbox_notifications SET created_at=now()-interval '25 hours' WHERE id=$1",[c]);await deliverCustomerEmails(fail({code:'EAUTH'}));assert.equal(await st(c),'needs_review','old news is not sent late');
 });
 await S.run('5 a voided platform invoice can be replaced, and an operator who lifts a suspension is not overruled',async()=>{
  await q('DELETE FROM platform_tax_config');await inv.saveTaxConfig(op,{legalName:'P',address:'A',registrationNumber:'1',taxMode:'none',taxRateBps:0,taxLabel:'VAT',taxExemptReason:'x',invoicePrefix:'PF',paymentTermsDays:14,paymentInstructions:'b'});await inv.verifyTaxConfig(op);
  const id=R();await q("INSERT INTO platform_billing_rates(organisation_id,period_start,period_end,currency,base_minor,customer_minor,basis,configured_by) VALUES($1,'2026-01-01','2026-02-01','GBP',0,0,'peak',$2)",[A.org,op]);
  await q("INSERT INTO platform_billing_statements(organisation_id,period_start,id,period_end,currency,basis,base_minor,customer_minor,active_sum,active_peak,days,total_minor,state,published_at,published_by) VALUES($1,'2026-01-01',$2,'2026-02-01','GBP','peak',0,0,0,0,31,1000,'published',now(),$3)",[A.org,id,op]);
  const first=await inv.issueInvoice(op,id);await inv.voidInvoice(op,first.id,'wrong address');assert.ok((await inv.platformFinance(op)).uninvoiced.some((u:any)=>u.id===id),'offered again');
  const second=await inv.issueInvoice(op,id);assert.equal(second.duplicate,false);assert.notEqual(second.id,first.id);assert.equal((await inv.issueInvoice(op,id)).duplicate,true,'still only one live invoice');
  await inv.setTenantPolicy(op,A.org,7,true);await q("UPDATE platform_invoices SET due_at=now()-interval '9 days' WHERE id=$1",[second.id]);const suspended=async()=>Boolean((await q('SELECT billing_suspended_at x FROM organisations WHERE id=$1',[A.org])).rows[0].x);
  await inv.runDunning();assert.equal(await suspended(),true);await inv.setTenantSuspension(op,A.org,false);await inv.runDunning();assert.equal(await suspended(),false,'stays lifted');
 });
 await S.run('6 tenants with gaps in their usage do not stop others from being billed',async()=>{
  const orgs=Array.from({length:101},R),good=R();for(const o of [...orgs,good])await q('INSERT INTO organisations VALUES($1,$2)',[o,'Gap']);
  await q("INSERT INTO platform_billing_rates(organisation_id,period_start,period_end,currency,base_minor,customer_minor,basis,configured_by) SELECT o,'2020-01-01','2020-02-01','GBP',0,0,'peak',$2 FROM unnest($1::uuid[]) o",[orgs,op]);await q("INSERT INTO platform_billing_rates(organisation_id,period_start,period_end,currency,base_minor,customer_minor,basis,configured_by) VALUES($1,'2020-02-01','2020-03-01','GBP',5,0,'peak',$2)",[good,op]);
  await q("INSERT INTO platform_usage_daily(organisation_id,day,active_paid_customers) SELECT $1,d,1 FROM generate_series('2020-02-01'::date,'2020-02-29'::date,interval '1 day') d",[good]);
  try{await generateClosedPlatformStatements();assert.equal((await q('SELECT 1 FROM platform_billing_statements WHERE organisation_id=$1',[good])).rowCount,1);}
  finally{for(const t of ['platform_billing_statements','platform_usage_daily','platform_billing_rates'])await q('DELETE FROM '+t+' WHERE organisation_id=ANY($1)',[[...orgs,good]]).catch(()=>{});await removeOrganisations(q,orgs);}
 });
 await S.run('7 reconciliation reports our payments only, and none twice',async()=>{
  const merchant=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe','acct_x1',true,'verified')",[A.org,A.seller,merchant]);
  const pi=(id:string,o:object)=>({id,status:'succeeded',amount_received:600,currency:'gbp',latest_charge:{amount_refunded:0},...o}),mine={metadata:{plixfen_checkout:'c'}};
  const co=R();await q("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,state,expires_at,billing_mode) VALUES($1,$2,$3,$4,$5,$6,$7,'silo','x',600,'GBP',30,'settled',now(),'one_time')",[A.org,A.seller,co,A.customer,merchant,A.version,A.server]);
  await q("INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency,settled_at) VALUES($1,$2,$3,$4,$5,'pi_edge',600,'GBP',now()-interval '1 hour')",[A.org,A.seller,R(),merchant,co]);
  await q("INSERT INTO payment_exceptions(organisation_id,seller_id,id,merchant_id,provider,kind,code,external_payment_id,amount_minor,currency,detail) VALUES($1,$2,$3,$4,'stripe','unmatched','unmatched','pi_known',900,'GBP','d')",[A.org,A.seller,R(),merchant]);
  const since=new Date(Date.now()-3600000*3),data=[pi('pi_edge',mine),pi('pi_lost',mine),pi('pi_sub',{invoice:{subscription_details:{metadata:{plixfen_checkout:'c'}}}}),pi('pi_othershop',{}),pi('pi_known',mine)];let asked=Infinity;
  const f:typeof fetch=async(u,i)=>{asked=Number(new URL(String(u)).searchParams.get('created[gte]'));return listing(data)(u,i);};
  const run=await reconcileMerchant({organisation_id:A.org,seller_id:A.seller,id:merchant,provider:'stripe',external_account_id:'acct_x1'},since,{stripeKey:'sk_test_1',fetcher:f});
  assert.deepEqual(run.findings.map(x=>x.kind+':'+x.externalId).sort(),['missing_internal:pi_lost','missing_internal:pi_sub']);assert.ok(asked<=Math.floor(since.getTime()/1000)-86400,'a payment started before the window but settled in it is looked up too');
 });
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001','42703','42P01'].includes(e.code)&&!/immutable/.test(e.message))throw e;}};
 for(const t of ['reconciliation_findings','reconciliation_runs','seerr_account_observations','seerr_instances','migration_executions','migration_preview_targets','migration_batches','sandbox_assignments','inbox_notifications','credit_wallets','reseller_agreements','reseller_profiles'])await soft('DELETE FROM '+t+' WHERE organisation_id=$1',[A.org]);
 await A.cleanup();await soft('DELETE FROM platform_operators WHERE user_id=$1',[op]);await pool.end();S.finish();
}
