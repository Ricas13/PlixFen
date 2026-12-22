import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
process.env.ENABLE_STRIPE_TEST_CHECKOUT='true';process.env.ENABLE_PROVIDER_SANDBOX='true';process.env.MEDIA_ENCRYPTION_KEY='a'.repeat(64);
process.env.MEDIA_ALLOWED_ORIGINS='https://media.example.test';process.env.MEDIA_SANDBOX_ORIGINS='https://media.example.test';
const {pool,migrate}=await import('../packages/db/connection.ts');
const pay=await import('../packages/db/payments.ts');const {preparePlanChange}=await import('../packages/db/plan-changes.ts');
const {grantAccess}=await import('../packages/db/manual-access.ts');const {reconcileSandboxSilo,revealSandboxCredentials}=await import('../packages/db/sandbox-delivery.ts');
const {encryptCredential}=await import('../packages/domain/media-discovery.ts');const {publishVersion}=await import('../packages/db/storefront.ts');
const refunds=await import('../packages/db/refunds.ts');const wholesale=await import('../packages/db/wholesale-purchases.ts');
const {mkTenant}=await import('./support/tenant.ts');const {sections}=await import('./support/sections.ts');
// Money and delivery paths that no earlier review had read. Every section fails on the code before this change.
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a),hex=()=>R().replaceAll('-','');
const S=sections(),secret='whsec_test_'+hex(),now=Math.floor(Date.now()/1000);
const tenants:Awaited<ReturnType<typeof mkTenant>>[]=[];
const signed=(v:unknown)=>{const raw=Buffer.from(JSON.stringify(v));return {raw,sig:'t='+now+',v1='+createHmac('sha256',secret).update(now+'.').update(raw).digest('hex')};};
const deliver=(v:unknown)=>{const e=signed(v);return pay.settleStripeTestWebhook(e.raw,e.sig,secret,now) as Promise<any>;};
const evt=(account:string,type:string,object:Record<string,unknown>,id='evt_'+hex())=>({id,type,account,livemode:false,data:{object:{livemode:false,...object}}});
// A seller with a verified Stripe test account, a second (premium) plan, and shortcuts to buy and pay.
async function shop(){
 const t=await mkTenant(q);tenants.push(t);const account='acct_'+hex().slice(0,14),merchant=R(),premiumPlan=R(),premium=R();
 await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[t.org,t.seller,merchant,account]);
 await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[t.org,t.seller,premiumPlan]);
 await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,'Premium','silo',3000,'GBP',30,4,'one_time')",[t.org,t.seller,premiumPlan,premium]);
 await q("INSERT INTO plan_servers VALUES($1,$2,$3,$4,'silo')",[t.org,t.seller,premium,t.server]);await q('INSERT INTO plan_libraries VALUES($1,$2,$3,$4)',[t.org,t.seller,premium,t.library]);await publishVersion({...t.actor,role:'admin'} as any,premium);
 const u={organisationId:t.org,sellerId:t.seller,userId:t.cuser};
 const launch=async(quote:{id:string;amountMinor:number})=>{const s=await pay.openTestCheckout(u,quote.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+quote.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));
  return {id:quote.id,amount:quote.amountMinor,session:s.id,pi:'pi_'+quote.id.replaceAll('-','')};};
 const settle=(c:{id:string;amount:number;session:string;pi:string},over:Record<string,unknown>={})=>deliver(evt(account,'checkout.session.completed',{id:c.session,mode:'payment',payment_status:'paid',payment_intent:c.pi,amount_total:c.amount,currency:'gbp',metadata:{plixfen_checkout:c.id},...over}));
 const buy=async()=>{const c=await launch(await pay.prepareTestCheckout(u,t.version,t.server));const r=await settle(c);assert.equal(r.status,'settled');return {...c,sub:r.subscriptionId as string};};
 // Move a subscription so that only `hours` of its 30 days are left.
 const almostOver=async(sub:string,hours:number)=>{for(const [tb,a,b] of [['commercial_subscriptions','period_start','period_end'],['paid_value_intervals','starts_at','ends_at']] as const)await q(`UPDATE ${tb} SET ${a}=now()+make_interval(hours=>$2)-interval '30 days',${b}=now()+make_interval(hours=>$2) WHERE ${tb==='commercial_subscriptions'?'id':'subscription_id'}=$1`,[sub,hours]);
  await q('UPDATE paid_value_intervals i SET starts_at=s.period_start,ends_at=s.period_end FROM commercial_subscriptions s WHERE s.id=i.subscription_id AND i.subscription_id=$1',[sub]);};
 return {...t,account,merchant,premium,u,launch,settle,buy,almostOver};
}
const silo=()=>{let remote:any=null,creates=0;const fetcher:typeof fetch=async(input,init)=>{const m=init?.method??'GET',p=new URL(String(input)).pathname;
 if(m==='POST'&&p==='/api/v2/admin/users'){creates++;const b=JSON.parse(String(init?.body));remote={id:'42',username:b.username,role:'user',is_owner:false,enabled:true,max_streams:1,library_ids:[]};return Response.json({id:'42'},{status:201});}
 if(m==='GET')return Response.json(remote,{headers:{ETag:'"m"'}});if(m==='PUT'){remote={...remote,...JSON.parse(String(init?.body))};return new Response(null,{status:204});}throw Error('unexpected provider call '+m+' '+p);};
 return {fetcher,get remote(){return remote;},get creates(){return creates;}};};
const connect=(t:{org:string;server:string})=>q("UPDATE media_servers SET base_url='https://media.example.test',encrypted_api_key=$3,last_discovery_attempt_at=now() WHERE organisation_id=$1 AND id=$2",[t.org,t.server,encryptCredential('mock-key','a'.repeat(64),t.org+':'+t.server)]);
try{
 await S.run('1a an upgrade that can no longer be applied buys only the time it paid for, at the real plan price',async()=>{
  const t=await shop(),first=await t.buy();await t.almostOver(first.sub,24);
  const quote=await preparePlanChange(t.u,first.sub,t.premium);assert.ok(quote.amountMinor<100,'the prorated difference for one day is small ('+quote.amountMinor+')');
  const c=await t.launch(quote);await q("UPDATE commercial_subscriptions SET period_end=period_end+interval '30 days' WHERE id=$1",[first.sub]); // the plan moved while the customer was paying
  const r=await t.settle(c);assert.equal(r.status,'settled','the money is still accepted');
  const s=(await q('SELECT version_id,price_minor::int AS price,extract(epoch FROM period_end-period_start)/86400 AS days FROM commercial_subscriptions WHERE id=$1',[r.subscriptionId])).rows[0];
  assert.equal(s.version_id,t.premium);assert.ok(Number(s.days)<=1.01,'a '+quote.amountMinor+'p top-up must not buy '+Number(s.days).toFixed(1)+' days of a 30.00 plan');assert.equal(s.price,3000,'and it must never become the renewal price');
  assert.equal((await q("SELECT count(*)::int n FROM payment_exceptions WHERE organisation_id=$1 AND code='operation_not_applied'",[t.org])).rows[0].n,1,'flagged for a person');
 });
 await S.run('1b a plan cannot be extended while an upgrade for it is waiting to be paid',async()=>{
  const t=await shop(),first=await t.buy();await t.almostOver(first.sub,24);await t.launch(await preparePlanChange(t.u,first.sub,t.premium));
  await assert.rejects(pay.prepareTestExtension(t.u,first.sub),/change_already_pending/);
 });
 await S.run('2a customers given access by hand get a real media account',async()=>{
  const t=await shop();await connect(t);const g=await grantAccess(t.actor,{customerId:t.customer,versionId:t.version,serverId:t.server,days:'30',kind:'comp',method:'',amount:'',currency:'',note:''});
  const m=silo();const r=await reconcileSandboxSilo(t.org,t.seller,g.subscriptionId,m.fetcher);assert.equal(r.state,'verified');assert.equal(m.creates,1);assert.equal(m.remote.enabled,true);assert.deepEqual(m.remote.library_ids,['lib1']);
  const cred=await revealSandboxCredentials(t.u,g.subscriptionId);assert.ok(cred.password.length>10,'and can collect their sign-in');
 });
 await S.run('2b customers given access by hand can renew online at the plan price',async()=>{
  const t=await shop();const g=await grantAccess(t.actor,{customerId:t.customer,versionId:t.version,serverId:t.server,days:'5',kind:'payment',method:'cash',amount:'1.00',currency:'GBP',note:''});
  const quote=await pay.prepareTestExtension(t.u,g.subscriptionId);assert.equal(quote.amountMinor,600);
  const r=await t.settle(await t.launch(quote));assert.equal(r.subscriptionId,g.subscriptionId,'the same plan is extended, not a second one started');
  assert.ok(new Date((await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[g.subscriptionId])).rows[0].period_end).getTime()>Date.now()+34*86400000);
 });
 await S.run('3 refunding an unmatched or double payment in Stripe closes it here instead of failing',async()=>{
  const t=await shop(),c=await t.buy();const pi='pi_second'+hex();assert.equal((await t.settle(c,{payment_intent:pi})).reason,'extra_payment');
  const refund=(n:number,id?:string)=>deliver(evt(t.account,'charge.refunded',{id:'ch_'+pi.slice(3),paid:true,payment_intent:pi,amount:600,amount_refunded:n,currency:'gbp'},id));
  assert.equal((await refund(200)).status,'exception_refund_partial');const state=async()=>(await q('SELECT state,resolution FROM payment_exceptions WHERE external_payment_id=$1',[pi])).rows[0];
  assert.equal((await state()).state,'open','a part refund still needs a person');assert.equal((await refund(600)).status,'exception_refunded');assert.equal((await state()).state,'resolved');assert.match((await state()).resolution,/refunded/i);
 });
 await S.run('4 Stripe activity that has nothing to do with PlixFen is acknowledged, not retried until Stripe gives up',async()=>{
  const t=await shop(),other='pi_other'+hex();
  const unrelated=[evt(t.account,'charge.refunded',{id:'ch_x'+hex(),paid:true,payment_intent:other,amount:900,amount_refunded:900,currency:'gbp'}),
   evt(t.account,'charge.refunded',{id:'ch_y'+hex(),paid:true,payment_intent:other,amount:900,amount_refunded:900,currency:'jpy'}),evt(t.account,'charge.refunded',{id:'ch_z'+hex(),paid:true,payment_intent:null,amount:900,amount_refunded:900,currency:'gbp'}),
   evt(t.account,'charge.dispute.created',{id:'dp_x'+hex(),payment_intent:other,amount:900,currency:'gbp',status:'needs_response',reason:'fraudulent'}),evt(t.account,'charge.dispute.created',{id:'dp_y'+hex(),payment_intent:null,amount:900,currency:'jpy',status:'needs_response'}),
   evt(t.account,'checkout.session.completed',{id:'cs_test_'+hex(),mode:'payment',payment_status:'paid',payment_intent:other,amount_total:900,currency:'gbp',metadata:{}}),evt(t.account,'checkout.session.completed',{id:'cs_test_'+hex(),mode:'subscription',status:'complete',subscription:'sub_'+hex(),metadata:null}),
   evt(t.account,'checkout.session.expired',{id:'cs_test_'+hex(),mode:'payment',status:'expired',payment_status:'unpaid',metadata:{}}),
   evt('acct_gone'+hex().slice(0,8),'charge.refunded',{id:'ch_g'+hex(),paid:true,payment_intent:other,amount:900,amount_refunded:900,currency:'gbp'})];
  const out:string[]=[];for(const e of unrelated)try{out.push((await deliver(e)).status);}catch(x:any){out.push('REJECTED '+e.type+': '+x.message);}
  assert.deepEqual([...new Set(out)],['ignored'],out.join(' | '));
  assert.equal((await q('SELECT count(*)::int n FROM payment_exceptions WHERE organisation_id=$1',[t.org])).rows[0].n,0,'and creates no repair work');
  const real=await t.buy();assert.equal((await deliver(evt(t.account,'charge.refunded',{id:'ch_r'+hex(),paid:true,payment_intent:real.pi,amount:600,amount_refunded:100,currency:'gbp'}))).status,'refund_recorded','real refunds still work');
 });
 await S.run('5 a late invoice never brings a cancelled subscription back to life',async()=>{
  const t=await shop(),plan=R(),ver=R();await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[t.org,t.seller,plan]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,'Monthly','silo',600,'GBP',30,2,'recurring')",[t.org,t.seller,plan,ver]);
  await q("INSERT INTO plan_servers VALUES($1,$2,$3,$4,'silo')",[t.org,t.seller,ver,t.server]);await q('INSERT INTO plan_libraries VALUES($1,$2,$3,$4)',[t.org,t.seller,ver,t.library]);await publishVersion({...t.actor,role:'admin'} as any,ver);
  const c=await t.launch(await pay.prepareTestCheckout(t.u,ver,t.server)),sub='sub_'+hex(),meta={plixfen_checkout:c.id};
  await deliver(evt(t.account,'checkout.session.completed',{id:c.session,mode:'subscription',status:'complete',subscription:sub,metadata:meta}));
  const invoice=(start:number,n:string)=>evt(t.account,'invoice.paid',{id:'in_'+n+hex(),subscription:sub,subscription_details:{metadata:meta},status:'paid',paid:true,paid_out_of_band:false,billing_reason:n==='a'?'subscription_create':'subscription_cycle',payment_intent:'pi_'+n+hex(),amount_paid:600,amount_due:600,currency:'gbp',lines:{has_more:false,data:[{type:'subscription',proration:false,quantity:1,subscription:sub,amount:600,currency:'gbp',period:{start,end:start+30*86400}}]}});
  await deliver(invoice(now-86400,'a'));await deliver(evt(t.account,'customer.subscription.deleted',{id:sub,status:'canceled',metadata:meta}));
  assert.equal((await deliver(invoice(now+29*86400,'b'))).status,'settled','the money is accepted');
  assert.equal((await q('SELECT status FROM recurring_contracts WHERE organisation_id=$1',[t.org])).rows[0].status,'ended','but the subscription stays cancelled');
 });
 await S.run('6 an upgrade smaller than the currency\'s minimum charge is applied free, not sent to a processor that refuses it',async()=>{
  const t=await shop();for(const v of [t.version,t.premium])assert.ok(v);await q('ALTER TABLE plan_versions DISABLE TRIGGER USER');
  try{await q("UPDATE plan_versions SET currency='SEK' WHERE organisation_id=$1",[t.org]);}finally{await q('ALTER TABLE plan_versions ENABLE TRIGGER USER');}
  const c=await t.launch(await pay.prepareTestCheckout(t.u,t.version,t.server));const r=await t.settle(c,{currency:'sek'});await t.almostOver(r.subscriptionId,24);
  const {changePlan}=await import('../packages/db/plan-changes.ts');const out=await changePlan(t.u,r.subscriptionId,t.premium);assert.equal(out.applied,true,'0.80 SEK is below the 3.00 SEK minimum');
 });
 await S.run('7 a refund whose reply was lost can be checked, and does not block that payment for ever',async()=>{
  const t=await shop(),c=await t.buy();const pid=(await q('SELECT id FROM payment_transactions WHERE external_payment_id=$1',[c.pi])).rows[0].id;
  await assert.rejects(refunds.requestRetailRefund(t.actor,pid,100,'sk_test_x',async()=>{throw Error('timeout');}),/refund_requires_review/);
  const req=(await q('SELECT id FROM retail_refund_requests WHERE payment_id=$1',[pid])).rows[0].id;const seen:string[]=[];
  const list=(data:unknown[]):typeof fetch=>async(i)=>{seen.push(String(i));return Response.json(String(i).includes('?')?{object:'list',has_more:false,data}:data[0]);};
  await assert.rejects(refunds.verifyRetailRefund(t.actor,pid,'sk_test_x',list([])),/refund_requires_review/);assert.ok(seen[0]?.includes('/v1/refunds?payment_intent='+c.pi),'Stripe is asked what happened');
  assert.equal((await q('SELECT count(*)::int n FROM retail_refund_requests WHERE id=$1 AND state<>$2',[req,'failed'])).rows[0].n,1,'too soon to be sure: still held');
  await q("UPDATE retail_refund_requests SET created_at=now()-interval '2 days' WHERE id=$1",[req]);await assert.rejects(refunds.verifyRetailRefund(t.actor,pid,'sk_test_x',list([])),/refund_not_sent/);
  const second=await refunds.requestRetailRefund(t.actor,pid,100,'sk_test_x',async()=>{throw Error('timeout');}).catch(()=>null);assert.equal(second,null);
  const req2=(await q("SELECT id FROM retail_refund_requests WHERE payment_id=$1 AND state='needs_review'",[pid])).rows[0].id;assert.notEqual(req2,req,'a new refund could be started');
  await deliver(evt(t.account,'charge.refunded',{id:'ch_l'+hex(),paid:true,payment_intent:c.pi,amount:600,amount_refunded:100,currency:'gbp'}));
  assert.equal(await refunds.verifyRetailRefund(t.actor,pid,'sk_test_x',list([{id:'re_found',payment_intent:c.pi,amount:100,status:'succeeded',metadata:{plixfen_refund:req2}}])),req2,'one that did go through is found and confirmed');
 });
 await S.run('8 a reseller\'s late wholesale payment is credited, not lost',async()=>{
  const t=await shop(),rs=R(),ru=R();await q("INSERT INTO sellers VALUES($1,$2,'reseller')",[t.org,rs]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[ru,ru+'@fx.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'reseller')",[t.org,rs,ru]);
  await q("INSERT INTO reseller_agreements(organisation_id,seller_id,mode,status,paid_through) VALUES($1,$2,'credits','active',now()+interval '10 days')",[t.org,rs]);await q('INSERT INTO credit_wallets(organisation_id,seller_id,balance_units,reserved_units) VALUES($1,$2,0,0) ON CONFLICT DO NOTHING',[t.org,rs]);
  const offer=await wholesale.saveFundingOffer(t.actor,rs,'credits',500,1000,'GBP'),a={organisationId:t.org,sellerId:rs,userId:ru},id=await wholesale.prepareFundingPurchase(a,offer);
  const s=await wholesale.launchFundingPurchase(a,id,{key:'sk_test_x',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/x',livemode:false}));
  await q("UPDATE reseller_funding_purchases SET state='expired' WHERE id=$1",[id]);
  const paid=(over:Record<string,unknown>={})=>deliver(evt(t.account,'checkout.session.completed',{id:s.id,mode:'payment',payment_status:'paid',payment_intent:'pi_w'+id.replaceAll('-',''),amount_total:1000,currency:'gbp',metadata:{plixfen_checkout:id},...over}));
  assert.equal((await paid()).status,'funding_settled');const bal=async()=>Number((await q('SELECT balance_units FROM credit_wallets WHERE seller_id=$1',[rs])).rows[0].balance_units);assert.equal(await bal(),500);
  assert.equal((await paid()).status,'funding_duplicate');assert.equal((await paid({payment_intent:'pi_again'+hex()})).reason,'extra_payment','a second payment is recorded for repair');assert.equal(await bal(),500,'and never credited twice');
 });
 await S.run('9 a long history of ended customers does not starve the ones who are paying',async()=>{
  const {dueForReconcile}=await import('../packages/db/sandbox-delivery.ts');const t=await shop(),live=await t.buy();
  await q(`INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) SELECT $1,$2,gen_random_uuid(),$3,$4,'silo',$5,'expired',now()-interval '90 days',now()-interval '60 days',600,'GBP' FROM generate_series(1,300)`,[t.org,t.seller,t.customer,t.version,t.server]);
  await q("INSERT INTO desired_access(organisation_id,seller_id,subscription_id,policy,delivery_state,updated_at) SELECT organisation_id,seller_id,id,'{}','blocked_certification',now()-CASE WHEN state='expired' THEN interval '20 minutes' ELSE interval '2 minutes' END FROM commercial_subscriptions WHERE organisation_id=$1 ON CONFLICT(organisation_id,seller_id,subscription_id) DO UPDATE SET updated_at=excluded.updated_at",[t.org]);
  const due=(await dueForReconcile(100)).filter(x=>x.organisation_id===t.org);assert.deepEqual(due.map(x=>x.id),[live.sub]);
  const [ended]=(await q("SELECT id FROM commercial_subscriptions WHERE organisation_id=$1 AND state='expired' LIMIT 1",[t.org])).rows;await q("INSERT INTO sandbox_assignments(organisation_id,seller_id,subscription_id,server_id,username,external_user_id,state) VALUES($1,$2,$3,$4,'plixfen_x','7','verified')",[t.org,t.seller,ended.id,t.server]);
  assert.equal((await dueForReconcile(100)).filter(x=>x.organisation_id===t.org)[0]!.id,ended.id,'an ended customer whose account is still on comes first');
 });
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001','42703','42P01'].includes(e.code))throw e;}};
 for(const t of tenants){for(const tb of ['retail_refund_requests','sandbox_assignments','recurring_invoice_receipts','recurring_contracts','subscription_plan_history','reseller_funding_purchases','reseller_funding_offers','credit_entries','credit_wallets','reseller_agreements'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[t.org]);await t.cleanup();}
 await pool.end();S.finish();
}
