import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {configurePayPalSandbox,handlePayPalWebhook,openPayPalAny} from '../packages/db/paypal.ts';
import {openPayPalRecurringCheckout,confirmPayPalSubscription,cancelPayPalRecurring,reconcileOpenPayPalContracts} from '../packages/db/paypal-recurring.ts';
import {prepareTestCheckout} from '../packages/db/payments.ts';
import {publishVersion} from '../packages/db/storefront.ts';
// Contract/mock test: PayPal Billing API shapes are modelled on the documented v1 API and are NOT live-verified.
process.env.ENABLE_PAYPAL_SANDBOX='true';process.env.PUBLIC_ORIGIN='https://plixfen.example.test';process.env.AUTH_ENCRYPTION_KEY='a'.repeat(64);
await migrate();
const org=randomUUID(),seller=randomUUID(),admin=randomUUID(),user=randomUUID(),other=randomUUID(),customer=randomUUID(),otherCustomer=randomUUID(),server=randomUUID(),group=randomUUID(),plan=randomUUID(),version=randomUUID();
const a={organisationId:org,sellerId:seller,userId:admin,role:'admin'},u={organisationId:org,sellerId:seller,userId:user},credentials={merchant:'PPREC'+Date.now(),client:'sandbox-client',secret:'sandbox-secret',webhook:'WEBHOOKREC'+Date.now()};
const run=String(Date.now());const q=(sql:string,args:unknown[]=[])=>pool.query(sql,args);
const plans=new Map<string,any>(),orders=new Map<string,any>();let sub:any=null,txs:any[]=[],verification='SUCCESS',productCalls=0,planCalls=0,cancelCalls=0;
const mock:typeof fetch=async(input,init)=>{
 const url=new URL(String(input)),p=url.pathname,method=init?.method??'GET';assert.equal(url.origin,'https://api-m.sandbox.paypal.com');assert.equal(init?.redirect,'error');
 if(p==='/v1/oauth2/token')return Response.json({access_token:'test-token'});
 if(p==='/v1/notifications/webhooks/'+credentials.webhook)return Response.json({id:credentials.webhook,url:process.env.PUBLIC_ORIGIN+'/webhooks/paypal/test/'+credentials.merchant,event_types:[{name:'PAYMENT.CAPTURE.COMPLETED'}]});
 if(p==='/v1/notifications/verify-webhook-signature')return Response.json({verification_status:verification});
 if(p==='/v2/checkout/orders'&&method==='POST'){const body=JSON.parse(String(init!.body)),id='ORDER'+orders.size;orders.set(id,{id,intent:'CAPTURE',status:'CREATED',purchase_units:[{...body.purchase_units[0],payee:{merchant_id:credentials.merchant}}]});return Response.json({id,links:[{rel:'payer-action',href:'https://www.sandbox.paypal.com/checkoutnow?token='+id}]});}
 if(orders.has(p.split('/')[4]!))return Response.json(orders.get(p.split('/')[4]!));
 if(p==='/v1/catalogs/products'){productCalls++;const b=JSON.parse(String(init!.body));assert.equal(b.type,'SERVICE');return Response.json({id:'PROD'+productCalls});}
 if(p==='/v1/billing/plans'&&method==='POST'){planCalls++;const b=JSON.parse(String(init!.body)),id='P-'+planCalls;plans.set(id,{id,status:'ACTIVE',billing_cycles:b.billing_cycles});assert.equal(b.payment_preferences.auto_bill_outstanding,true);return Response.json({id});}
 if(p.startsWith('/v1/billing/plans/'))return Response.json(plans.get(p.split('/').at(-1)!));
 if(p==='/v1/billing/subscriptions'&&method==='POST'){const b=JSON.parse(String(init!.body));assert.match(b.application_context.return_url,/^https:\/\/plixfen\.example\.test\//);sub={id:'I-SUB'+Date.now(),plan_id:b.plan_id,custom_id:b.custom_id,status:'APPROVAL_PENDING',billing_info:{failed_payments_count:0}};return Response.json({id:sub.id,links:[{rel:'approve',href:'https://www.sandbox.paypal.com/webapps/billing/subscriptions?ba_token=X'}]});}
 if(p.endsWith('/transactions')){return Response.json({transactions:txs});}
 if(p.endsWith('/cancel')){cancelCalls++;sub.status='CANCELLED';return new Response(null,{status:204});}
 if(p.startsWith('/v1/billing/subscriptions/'))return Response.json(sub);
 throw Error('unexpected mock call '+method+' '+p);
};
const tx=(id:string,amount:string,time:Date,cur='GBP')=>({id,status:'COMPLETED',amount_with_breakdown:{gross_amount:{currency_code:cur,value:amount}},time:time.toISOString()});
const count=async(sql:string,args:unknown[])=>Number((await q(sql,args)).rows[0].count);
try{
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'PayPal recurring']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);
 for(const id of [admin,user,other])await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@example.test']);
 await q("INSERT INTO memberships VALUES($1,$2,$3,'admin'),($1,$2,$4,'customer'),($1,$2,$5,'customer')",[org,seller,admin,user,other]);
 for(const [uid,cid] of [[user,customer],[other,otherCustomer]]){await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,seller,cid,uid+'@example.test','Fixture']);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org,seller,cid,uid]);}
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only) VALUES($1,$2,'silo','London',true,true,now(),10,true)",[org,server]);
 await q('INSERT INTO library_groups VALUES($1,$2,$3)',[org,group,'Movies']);await q("INSERT INTO discovered_libraries(organisation_id,server_id,external_id,name) VALUES($1,$2,'lib1','Movies')",[org,server]);await q("INSERT INTO library_mappings VALUES($1,$2,$3,'lib1')",[org,server,group]);
 await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[org,seller,plan]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,'Recurring fixture','silo',600,'GBP',30,2,'recurring')",[org,seller,plan,version]);await q("INSERT INTO plan_servers VALUES($1,$2,$3,$4,'silo')",[org,seller,version,server]);await q('INSERT INTO plan_libraries VALUES($1,$2,$3,$4)',[org,seller,version,group]);await publishVersion(a,version);
 await configurePayPalSandbox(a,credentials,mock);
 // Checkout creation and seller-specific plan/product creation with authoritative readback.
 const checkout=await prepareTestCheckout(u,version,server,'paypal');
 await assert.rejects(openPayPalAny({...u,userId:other},checkout.id,mock),/checkout_not_found/);
 const opened=await openPayPalAny(u,checkout.id,mock);assert.match(opened.url,/^https:\/\/www\.sandbox\.paypal\.com\//);assert.equal(planCalls,1);assert.equal(productCalls,1);
 const contractId=(await q('SELECT id FROM recurring_contracts WHERE checkout_id=$1',[checkout.id])).rows[0].id;
 assert.equal((await q('SELECT status FROM recurring_contracts WHERE id=$1',[contractId])).rows[0].status,'awaiting_payment');
 // Returning from PayPal without an active subscription grants nothing.
 await confirmPayPalSubscription(u,checkout.id,mock);assert.equal(await count('SELECT count(*) FROM commercial_subscriptions WHERE organisation_id=$1',[org]),0);
 await assert.rejects(confirmPayPalSubscription({...u,userId:other},checkout.id,mock),/checkout_not_found/);
 const t0=new Date(Date.now()-60000);sub.status='ACTIVE';
 // Valid first payment settles exactly once even when synced repeatedly or concurrently.
 txs=[tx('SALE1-'+run,'6.00',t0)];
 await Promise.all([confirmPayPalSubscription(u,checkout.id,mock),confirmPayPalSubscription(u,checkout.id,mock),confirmPayPalSubscription(u,checkout.id,mock)].map(p=>p.catch(()=>null)));await confirmPayPalSubscription(u,checkout.id,mock);
 const subRow=(await q('SELECT id,period_start,period_end,state FROM commercial_subscriptions WHERE organisation_id=$1',[org])).rows;assert.equal(subRow.length,1);assert.equal(subRow[0].state,'paid');
 assert.equal(await count('SELECT count(*) FROM paid_value_intervals WHERE subscription_id=$1',[subRow[0].id]),1);assert.equal(await count('SELECT count(*) FROM payment_transactions WHERE external_payment_id=$1',['SALE1-'+run]),1);
 assert.equal((await q('SELECT status FROM recurring_contracts WHERE id=$1',[contractId])).rows[0].status,'active');
 // Provisioning job queued by settlement, not by return.
 assert.equal(await count("SELECT count(*) FROM provider_jobs WHERE organisation_id=$1 AND kind='sandbox_reconcile'",[org]),1);
 // Renewal is contiguous with the previous paid period.
 const firstEnd=new Date(subRow[0].period_end);txs.push(tx('SALE2-'+run,'6.00',new Date(firstEnd.getTime()-3600000)));
 await confirmPayPalSubscription(u,checkout.id,mock);
 const renewed=(await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[subRow[0].id])).rows[0];assert.equal(new Date(renewed.period_end).getTime(),firstEnd.getTime()+30*86400000);
 assert.equal(await count('SELECT count(*) FROM paid_value_intervals WHERE subscription_id=$1',[subRow[0].id]),2);
 // Failed recurring payment: past due, customer's paid period and subscription are preserved.
 sub.status='SUSPENDED';sub.billing_info.failed_payments_count=3;await confirmPayPalSubscription(u,checkout.id,mock);
 assert.equal((await q('SELECT status FROM recurring_contracts WHERE id=$1',[contractId])).rows[0].status,'past_due');assert.equal((await q('SELECT state FROM commercial_subscriptions WHERE id=$1',[subRow[0].id])).rows[0].state,'paid');
 // Webhooks only trigger authenticated reconciliation; spoofed webhooks are rejected, missing webhooks are recovered by the worker.
 verification='FAILURE';const hook=(type:string)=>Buffer.from(JSON.stringify({id:'WH-'+randomUUID(),event_type:type,resource:{id:sub.id,billing_agreement_id:sub.id}}));
 const headers={'paypal-auth-algo':'SHA256withRSA','paypal-cert-url':'https://api.sandbox.paypal.com/cert','paypal-transmission-id':'t','paypal-transmission-sig':'s','paypal-transmission-time':new Date().toISOString()};
 await assert.rejects(handlePayPalWebhook(credentials.merchant,hook('BILLING.SUBSCRIPTION.ACTIVATED'),headers,mock),/invalid_paypal_webhook/);verification='SUCCESS';
 // Recovery: payment finally succeeds out of band; a delayed/duplicate webhook reconciles it.
 sub.status='ACTIVE';sub.billing_info.failed_payments_count=0;txs.push(tx('SALE3-'+run,'6.00',new Date(firstEnd.getTime()+30*86400000-3600000)));
 const res=await handlePayPalWebhook(credentials.merchant,hook('PAYMENT.SALE.COMPLETED'),headers,mock);assert.equal(res.status,'recurring_reconciled');await handlePayPalWebhook(credentials.merchant,hook('PAYMENT.SALE.COMPLETED'),headers,mock);
 assert.equal(await count('SELECT count(*) FROM paid_value_intervals WHERE subscription_id=$1',[subRow[0].id]),3);assert.equal((await q('SELECT status FROM recurring_contracts WHERE id=$1',[contractId])).rows[0].status,'active');
 await assert.rejects(handlePayPalWebhook('UNKNOWNMERCHANT',hook('PAYMENT.SALE.COMPLETED'),headers,mock),/merchant_not_configured/);
 await q('UPDATE recurring_contracts SET last_synced_at=now()-interval \'1 hour\' WHERE id=$1',[contractId]);assert.ok(await reconcileOpenPayPalContracts(mock)>=1);
 // Cancellation is confirmed by readback and preserves already-paid access.
 await cancelPayPalRecurring(u,contractId,mock);assert.equal(cancelCalls,1);
 const ended=(await q('SELECT c.status,s.cancel_at_period_end,s.state FROM recurring_contracts c JOIN commercial_subscriptions s ON s.id=c.subscription_id WHERE c.id=$1',[contractId])).rows[0];assert.deepEqual([ended.status,ended.cancel_at_period_end,ended.state],['ended',true,'paid']);
 // Money PayPal collected is always recorded: a payment that lands after cancellation, or for another amount, extends access and is listed for a person; the contract stays ended.
 const {syncPayPalContract}=await import('../packages/db/paypal-recurring.ts');const endBefore=new Date((await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[subRow[0].id])).rows[0].period_end).getTime();
 txs.push(tx('SALE4-'+run,'5.99',new Date()));await syncPayPalContract(contractId,[org,seller],mock);await syncPayPalContract(contractId,[org,seller],mock);
 assert.equal((await q('SELECT status FROM recurring_contracts WHERE id=$1',[contractId])).rows[0].status,'ended');assert.equal(new Date((await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[subRow[0].id])).rows[0].period_end).getTime(),endBefore+30*86400000,'counted once');
 assert.equal((await q('SELECT amount_minor::int a FROM payment_transactions WHERE external_payment_id=$1',['SALE4-'+run])).rows[0].a,599,'what was received is what is recorded');
 assert.deepEqual((await q('SELECT code FROM payment_exceptions WHERE external_payment_id=$1 ORDER BY code',['SALE4-'+run])).rows.map(r=>r.code),['amount_differs','contract_already_ended']);
 // Abandoned approval: checkout expiry releases the contract.
 const checkout2=await prepareTestCheckout(u,version,server,'paypal');await openPayPalAny(u,checkout2.id,mock);const c2=(await q('SELECT id FROM recurring_contracts WHERE checkout_id=$1',[checkout2.id])).rows[0].id;
 await q("UPDATE checkout_intents SET expires_at=now()-interval '1 minute' WHERE id=$1",[checkout2.id]);sub.status='APPROVAL_PENDING';txs=[];
 await syncPayPalContract(c2,[org,seller],mock);
 assert.equal((await q('SELECT status FROM recurring_contracts WHERE id=$1',[c2])).rows[0].status,'ended');assert.equal((await q('SELECT state FROM checkout_intents WHERE id=$1',[checkout2.id])).rows[0].state,'expired');
 // The customer approves after our checkout expired: PayPal is now billing them, so the subscription is live again (and can be cancelled) rather than charging unseen.
 sub.status='ACTIVE';txs=[tx('SALE5-'+run,'6.00',new Date())];await syncPayPalContract(c2,[org,seller],mock);
 const revived=(await q('SELECT status,cancel_at_end,subscription_id FROM recurring_contracts WHERE id=$1',[c2])).rows[0];assert.equal(revived.status,'active');assert.equal(revived.cancel_at_end,false);assert.ok(revived.subscription_id);
 console.log('PayPal recurring subscription lifecycle, reconciliation and failure recovery verified (mock; live PayPal unverified)');
}finally{await pool.end();}
