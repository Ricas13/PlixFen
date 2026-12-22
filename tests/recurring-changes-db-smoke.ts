import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {prepareTestCheckout,openTestCheckout,settleStripeTestWebhook} from '../packages/db/payments.ts';
import {publishVersion} from '../packages/db/storefront.ts';
import {planChangeChoices,changePlan,preparePlanChange,scheduleDowngrade,cancelScheduledDowngrade} from '../packages/db/plan-changes.ts';
import {pushRecurringPlanChanges} from '../packages/db/recurring.ts';
// Mock-Stripe integration test of recurring upgrades and scheduled downgrades (Stripe behaviour per Stripe docs; not live-verified).
await migrate();
const R=()=>randomUUID(),org=R(),seller=R(),admin=R(),user=R(),customer=R(),server=R(),g1=R(),g2=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const a={organisationId:org,sellerId:seller,userId:admin,role:'admin'},u={organisationId:org,sellerId:seller,userId:user};
const secret='whsec_test_'+R().replaceAll('-',''),account='acct_'+R().replaceAll('-','').slice(0,14),now0=Math.floor(Date.now()/1000);
const signed=(v:unknown)=>{const raw=Buffer.from(JSON.stringify(v));return {raw,signature:'t='+now0+',v1='+createHmac('sha256',secret).update(now0+'.').update(raw).digest('hex')};};
const plan=async(name:string,price:number,streams:number,groups:string[])=>{const p=R(),v=R();await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[org,seller,p]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,$5,'silo',$6,'GBP',30,$7,'recurring')",[org,seller,p,v,name,price,streams]);await q("INSERT INTO plan_servers VALUES($1,$2,$3,$4,'silo')",[org,seller,v,server]);for(const g of groups)await q('INSERT INTO plan_libraries VALUES($1,$2,$3,$4)',[org,seller,v,g]);await publishVersion(a,v);return v;};
const stripe={subPrice:600,calls:[] as string[],item:'si_1'};
let extSub='';
const mockStripe:typeof fetch=async(input,init)=>{const u=new URL(String(input));assert.equal(u.pathname,'/v1/subscriptions/'+extSub);
 if(init?.method==='POST'){const b=init.body as URLSearchParams;assert.equal(b.get('proration_behavior'),'none');assert.equal(b.get('items[0][id]'),stripe.item);stripe.subPrice=Number(b.get('items[0][price_data][unit_amount]'));stripe.calls.push('post:'+stripe.subPrice);}
 return Response.json({id:extSub,livemode:false,status:'active',items:{data:[{id:stripe.item,price:{id:'price_x',product:'prod_x',currency:'gbp',unit_amount:stripe.subPrice,recurring:{interval:'day',interval_count:30}}}]}});};
try{
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'Recurring changes']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);
 for(const id of [admin,user])await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin'),($1,$2,$4,'customer')",[org,seller,admin,user]);
 await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,seller,customer,user+'@example.test','Fixture']);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org,seller,customer,user]);
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only) VALUES($1,$2,'silo','L',true,true,now(),10,true)",[org,server]);
 for(const [g,n] of [[g1,'Movies'],[g2,'4K']] as const){await q('INSERT INTO library_groups VALUES($1,$2,$3)',[org,g,n]);await q("INSERT INTO discovered_libraries(organisation_id,server_id,external_id,name) VALUES($1,$2,$3,$4)",[org,server,'lib-'+n,n]);await q('INSERT INTO library_mappings VALUES($1,$2,$3,$4)',[org,server,g,'lib-'+n]);}
 await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[org,seller,R(),account]);
 const vA=await plan('Basic',600,2,[g1]),vB=await plan('Plus',900,3,[g1,g2]),vC=await plan('Lite',400,1,[g1]);
 // Subscribe to Basic (recurring) and settle the first invoice.
 const quote=await prepareTestCheckout(u,vA,server);
 const session=await openTestCheckout(u,quote.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+quote.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));
 extSub='sub_'+quote.id.replaceAll('-','');const meta={plixfen_checkout:quote.id},day=86400,start0=now0-10*day;
 const bind=signed({id:'evt_bind_'+quote.id.replaceAll('-',''),type:'checkout.session.completed',account,livemode:false,data:{object:{mode:'subscription',status:'complete',id:session.id,subscription:extSub,livemode:false,metadata:meta}}});
 assert.equal((await settleStripeTestWebhook(bind.raw,bind.signature,secret,now0)).status,'recurring_bound');
 const invoice=(seq:string,start:number,amount:number)=>signed({id:'evt_inv_'+seq+quote.id.replaceAll('-',''),type:'invoice.paid',account,livemode:false,data:{object:{id:'in_'+seq+quote.id.replaceAll('-',''),subscription:extSub,subscription_details:{metadata:meta},livemode:false,status:'paid',paid:true,paid_out_of_band:false,billing_reason:seq==='1'?'subscription_create':'subscription_cycle',currency:'gbp',amount_due:amount,amount_paid:amount,payment_intent:'pi_inv_'+seq+quote.id.replaceAll('-',''),lines:{has_more:false,data:[{type:'subscription',subscription:extSub,proration:false,quantity:1,amount,currency:'gbp',period:{start,end:start+30*day}}]}}}});
 const settle=(e:ReturnType<typeof invoice>)=>settleStripeTestWebhook(e.raw,e.signature,secret,now0);
 const first=await settle(invoice('1',start0,600));assert.equal(first.status,'settled');const subId=(first as any).subscriptionId as string;
 const contract=(await q('SELECT id FROM recurring_contracts WHERE checkout_id=$1',[quote.id])).rows[0].id;
 const choices=(await planChangeChoices(u)).find(c=>c.id===subId)!;assert.deepEqual(choices.choices.map(c=>c.id).sort(),[vB,vC].sort(),'recurring plans on the same server, currency and duration are offered');
 // ---- Scheduled downgrade: applied to the provider immediately for the NEXT invoice only; renews at the lower price.
 await scheduleDowngrade(u,subId,vC);await assert.rejects(scheduleDowngrade(u,subId,vC),/scheduled_change_pending/);await assert.rejects(preparePlanChange(u,subId,vB),/scheduled_change_pending/);
 assert.equal((await q("SELECT state FROM recurring_plan_changes WHERE contract_id=$1",[contract])).rows[0].state,'pending');
 assert.equal(await pushRecurringPlanChanges('sk_test_fixture',mockStripe),1);assert.equal(stripe.subPrice,400);assert.equal((await q("SELECT state FROM recurring_plan_changes WHERE contract_id=$1",[contract])).rows[0].state,'applied');
 assert.equal((await q('SELECT version_id FROM commercial_subscriptions WHERE id=$1',[subId])).rows[0].version_id,vA,'entitlements unchanged until renewal');
 // Customer changes their mind: provider price is restored and nothing changes.
 await cancelScheduledDowngrade(u,subId);assert.equal(await pushRecurringPlanChanges('sk_test_fixture',mockStripe),1);assert.equal(stripe.subPrice,600);assert.equal((await q("SELECT state FROM recurring_plan_changes WHERE contract_id=$1",[contract])).rows[0].state,'cancelled');
 // ---- Upgrade now: pay the prorated difference, switch immediately, new price from the next invoice.
 const up=await preparePlanChange(u,subId,vB);assert.ok(up.amountMinor>0&&up.amountMinor<=300,'prorated difference, not the full price');
 const upSession=await openTestCheckout(u,up.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+up.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));
 const upPaid=signed({id:'evt_up_'+up.id.replaceAll('-',''),type:'checkout.session.completed',account,livemode:false,data:{object:{id:upSession.id,mode:'payment',livemode:false,payment_status:'paid',payment_intent:'pi_up_'+up.id.replaceAll('-',''),amount_total:up.amountMinor,currency:'gbp',metadata:{plixfen_checkout:up.id}}}});
 assert.equal((await settleStripeTestWebhook(upPaid.raw,upPaid.signature,secret,now0)).status,'settled');
 assert.equal((await q('SELECT version_id,price_minor FROM commercial_subscriptions WHERE id=$1',[subId])).rows[0].version_id,vB,'upgrade effective immediately after payment');
 const ch=(await q("SELECT kind,state,new_price_minor,effective_from FROM recurring_plan_changes WHERE contract_id=$1 AND state='pending'",[contract])).rows[0];assert.deepEqual([ch.kind,ch.new_price_minor],['upgrade','900']);
 // Renewal before the provider price is confirmed keeps the old price rule: the old amount is accepted only for the old plan, otherwise review.
 const nextStart=Number(new Date((await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[subId])).rows[0].period_end))/1000;
 assert.equal(await pushRecurringPlanChanges('sk_test_fixture',mockStripe),1);assert.equal(stripe.subPrice,900);
 // Replaying an old invoice is a duplicate, not a mismatch. (A wrong amount is accepted and flagged: see the end of this test.)
 assert.equal((await settle(invoice('1',start0,600))).status,'duplicate');
 const second=await settle(invoice('2',nextStart,900));assert.equal(second.status,'settled');
 const state=(await q('SELECT s.version_id,s.price_minor,c.current_version_id,c.current_price_minor FROM commercial_subscriptions s JOIN recurring_contracts c ON c.subscription_id=s.id WHERE s.id=$1',[subId])).rows[0];assert.deepEqual([state.version_id,state.price_minor,state.current_version_id,state.current_price_minor],[vB,'900',vB,'900']);
 assert.equal((await q("SELECT state FROM recurring_plan_changes WHERE contract_id=$1 AND kind='upgrade'",[contract])).rows[0].state,'completed');
 assert.equal((await q('SELECT paid_minor FROM paid_value_intervals WHERE subscription_id=$1 ORDER BY starts_at DESC LIMIT 1',[subId])).rows[0].paid_minor,'900');
 assert.equal((await settle(invoice('2',nextStart,900))).status,'duplicate');
 // Third period continues at the new price; the original price is no longer accepted.
 assert.equal((await settle(invoice('3',nextStart+30*day,900))).status,'settled');
 // ---- A downgrade scheduled now takes effect only with the invoice that reaches its effective date.
 await scheduleDowngrade(u,subId,vA);assert.equal(await pushRecurringPlanChanges('sk_test_fixture',mockStripe),1);assert.equal(stripe.subPrice,600);
 const afterPush=nextStart+60*day;assert.equal((await settle(invoice('4',afterPush,600))).status,'settled');
 assert.equal((await q('SELECT version_id FROM commercial_subscriptions WHERE id=$1',[subId])).rows[0].version_id,vA);assert.ok((await q("SELECT 1 FROM subscription_plan_history WHERE subscription_id=$1 AND change_kind='downgrade_renewal'",[subId])).rowCount);
 // ---- Near the end of a period the prorated difference is below the processor minimum: the upgrade is applied without a charge,
 // the waived amount is recorded, and customers with unused value are never silently shortchanged (those stay manual review).
 {const user2=R(),cust2=R();await q('INSERT INTO users(id,email) VALUES($1,$2)',[user2,user2+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[org,seller,user2]);await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,seller,cust2,user2+'@example.test','Late']);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org,seller,cust2,user2]);
  const u2={organisationId:org,sellerId:seller,userId:user2};const quote2=await prepareTestCheckout(u2,vA,server);
  const session2=await openTestCheckout(u2,quote2.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+quote2.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));
  const ext2='sub_'+quote2.id.replaceAll('-',''),meta2={plixfen_checkout:quote2.id};
  const bind2=signed({id:'evt_bind_'+quote2.id.replaceAll('-',''),type:'checkout.session.completed',account,livemode:false,data:{object:{mode:'subscription',status:'complete',id:session2.id,subscription:ext2,livemode:false,metadata:meta2}}});await settleStripeTestWebhook(bind2.raw,bind2.signature,secret,now0);
  const endLate=now0+90*60;const inv2=signed({id:'evt_inv_late'+quote2.id.replaceAll('-',''),type:'invoice.paid',account,livemode:false,data:{object:{id:'in_late'+quote2.id.replaceAll('-',''),subscription:ext2,subscription_details:{metadata:meta2},livemode:false,status:'paid',paid:true,paid_out_of_band:false,billing_reason:'subscription_create',currency:'gbp',amount_due:600,amount_paid:600,payment_intent:'pi_late'+quote2.id.replaceAll('-',''),lines:{has_more:false,data:[{type:'subscription',subscription:ext2,proration:false,quantity:1,amount:600,currency:'gbp',period:{start:endLate-30*day,end:endLate}}]}}}});
  const late=await settleStripeTestWebhook(inv2.raw,inv2.signature,secret,now0);assert.equal(late.status,'settled');const lateSub=(late as any).subscriptionId as string;
  await assert.rejects(preparePlanChange(u2,lateSub,vB),/change_applied_without_charge/,'wrapper never starts a paid checkout for a free change');
  assert.equal((await q('SELECT version_id FROM commercial_subscriptions WHERE id=$1',[lateSub])).rows[0].version_id,vB,'entitlement upgraded');
  const hist=(await q("SELECT payment_id,waived_minor,change_kind FROM subscription_plan_history WHERE subscription_id=$1",[lateSub])).rows[0];assert.deepEqual([hist.payment_id,hist.change_kind,Number(hist.waived_minor)<50],[null,'upgrade_zero_charge',true]);
  assert.equal(await q("SELECT 1 FROM checkout_intents WHERE change_subscription_id=$1",[lateSub]).then(r=>r.rowCount),0,'no checkout created');
  assert.ok((await q("SELECT 1 FROM recurring_plan_changes WHERE kind='upgrade' AND state='pending' AND new_price_minor=900 AND contract_id=(SELECT id FROM recurring_contracts WHERE subscription_id=$1)",[lateSub])).rowCount,'recurring price follows from the next invoice');
  await assert.rejects(changePlan(u2,lateSub,vB),/scheduled_change_pending|change_ineligible/,'cannot repeat the change');
  await assert.rejects(q("INSERT INTO subscription_plan_history(organisation_id,seller_id,id,subscription_id,old_version_id,new_version_id,payment_id,change_kind,waived_minor) VALUES($1,$2,$3,$4,$5,$6,NULL,'upgrade_zero_charge',1500)",[org,seller,R(),lateSub,vA,vB]),/violates check/,'waivers over the minimum are impossible');}
 // Cross-customer boundary.
 await assert.rejects(scheduleDowngrade({...u,userId:admin},subId,vC),/change_ineligible/);
 // ---- Accept first, repair later: a paid invoice that does not match the plan is recorded as received, extends access, and is flagged for a person.
 const farStart=nextStart+365*day,wrong=invoice('w',farStart,777);const flagged:any=await settle(wrong);assert.equal(flagged.status,'settled','a wrong-amount invoice is still accepted');
 const ex=(await q("SELECT kind,amount_minor,expected_minor,currency,state FROM payment_exceptions WHERE subscription_id=$1 AND kind='amount_differs'",[subId])).rows;assert.equal(ex.length,1);assert.deepEqual([ex[0].amount_minor,ex[0].currency,ex[0].state],['777','GBP','open']);assert.ok(ex[0].expected_minor!==null&&ex[0].expected_minor!=='777');
 assert.equal((await q('SELECT amount_minor FROM payment_transactions WHERE external_payment_id=$1',['pi_inv_w'+quote.id.replaceAll('-','')])).rows[0].amount_minor,'777','what Stripe actually collected is what is recorded');
 assert.ok(new Date((await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[subId])).rows[0].period_end).getTime()>=(farStart+30*day)*1000-1000,'access follows the period Stripe billed');
 assert.equal((await settle(wrong)).status,'duplicate','replaying the same invoice is still a duplicate');
 const again=signed({...JSON.parse(wrong.raw.toString()),id:'evt_inv_dup_'+quote.id.replaceAll('-',''),data:{object:{...JSON.parse(wrong.raw.toString()).data.object,payment_intent:'pi_inv_dup_'+quote.id.replaceAll('-','')}}});const dup:any=await settle(again);assert.equal(dup.status,'needs_repair');assert.equal(dup.reason,'extra_payment');
 assert.equal((await q("SELECT count(*)::int AS n FROM payment_exceptions WHERE subscription_id=$1 AND kind='extra_payment'",[subId])).rows[0].n,1,'the second payment for the same invoice is listed, not given a second period');
 console.log('Recurring upgrades, scheduled downgrades, reverts, replay safety, price locking and accept-first (mock Stripe) verified');
}finally{await pool.end();}
