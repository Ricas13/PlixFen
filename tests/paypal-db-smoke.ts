import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {configurePayPalSandbox,openPayPalCheckout,capturePayPalCheckout,handlePayPalWebhook} from '../packages/db/paypal.ts';
import {prepareTestCheckout} from '../packages/db/payments.ts';
import {publishVersion} from '../packages/db/storefront.ts';
import {resolveDesiredAccess} from '../packages/db/operations.ts';
process.env.ENABLE_PAYPAL_SANDBOX='true';process.env.PUBLIC_ORIGIN='https://plixfen.example.test';process.env.AUTH_ENCRYPTION_KEY='a'.repeat(64);
await migrate();
const org=randomUUID(),seller=randomUUID(),admin=randomUUID(),user=randomUUID(),other=randomUUID(),customer=randomUUID(),otherCustomer=randomUUID(),server=randomUUID(),group=randomUUID(),plan=randomUUID(),version=randomUUID();
const a={organisationId:org,sellerId:seller,userId:admin,role:'admin'},u={organisationId:org,sellerId:seller,userId:user},credentials={merchant:'PAYPALTEST123',client:'sandbox-client',secret:'sandbox-secret',webhook:'WEBHOOK123'};
const q=(sql:string,args:unknown[])=>pool.query(sql,args);
const orders=new Map<string,any>();let captures=0,verification='SUCCESS';
const mock:typeof fetch=async(input,init)=>{
 const url=new URL(String(input)),p=url.pathname;assert.equal(url.origin,'https://api-m.sandbox.paypal.com');assert.equal(init?.redirect,'error');
 if(p==='/v1/oauth2/token')return Response.json({access_token:'test-token'});
 if(p==='/v1/notifications/webhooks/'+credentials.webhook)return Response.json({id:credentials.webhook,url:process.env.PUBLIC_ORIGIN+'/webhooks/paypal/test/'+credentials.merchant,event_types:[{name:'PAYMENT.CAPTURE.COMPLETED'}]});
 if(p==='/v1/notifications/verify-webhook-signature'){assert.equal(JSON.parse(String(init?.body)).webhook_id,credentials.webhook);return Response.json({verification_status:verification});}
 if(p==='/v2/checkout/orders'&&init?.method==='POST'){const body=JSON.parse(String(init.body)),id='ORDER'+orders.size;const unit={...body.purchase_units[0],payee:{merchant_id:credentials.merchant}};assert.equal(body.purchase_units[0].payee,undefined);assert.ok(new Headers(init.headers).get('PayPal-Request-Id')!.length<=38);orders.set(id,{id,intent:'CAPTURE',status:'CREATED',purchase_units:[unit]});return Response.json({id,links:[{rel:'payer-action',href:'https://www.sandbox.paypal.com/checkoutnow?token='+id}]});}
 const id=p.split('/')[4]!,order=orders.get(id);if(!order)throw Error('unknown mock order');
 if(p.endsWith('/capture')){captures++;assert.equal(order.status,'APPROVED');order.status='COMPLETED';order.purchase_units[0].payments={captures:[{id:'CAP'+id,status:'COMPLETED',final_capture:true,amount:order.purchase_units[0].amount}]};return Response.json(order);}
 return Response.json(order);
};
try{
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'PayPal fixture']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);
 for(const id of [admin,user,other])await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@example.test']);
 await q("INSERT INTO memberships VALUES($1,$2,$3,'admin'),($1,$2,$4,'customer'),($1,$2,$5,'customer')",[org,seller,admin,user,other]);
 for(const [uid,cid] of [[user,customer],[other,otherCustomer]]){await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,seller,cid,uid+'@example.test','Fixture']);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org,seller,cid,uid]);}
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only) VALUES($1,$2,'silo','London',true,true,now(),10,true)",[org,server]);
 await q('INSERT INTO library_groups VALUES($1,$2,$3)',[org,group,'Movies']);await q("INSERT INTO discovered_libraries(organisation_id,server_id,external_id,name) VALUES($1,$2,'lib1','Movies')",[org,server]);await q("INSERT INTO library_mappings VALUES($1,$2,$3,'lib1')",[org,server,group]);
 await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[org,seller,plan]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,'PayPal fixture','silo',600,'GBP',30,2,'one_time')",[org,seller,plan,version]);await q("INSERT INTO plan_servers VALUES($1,$2,$3,$4,'silo')",[org,seller,version,server]);await q('INSERT INTO plan_libraries VALUES($1,$2,$3,$4)',[org,seller,version,group]);await publishVersion(a,version);
 await assert.rejects(configurePayPalSandbox(u,credentials,mock),/forbidden/);
 await assert.rejects(configurePayPalSandbox(a,{...credentials,merchant:'WRONG'},mock),/paypal_webhook_registration_mismatch/);
 const merchant=await configurePayPalSandbox(a,credentials,mock);assert.ok(merchant);
 const checkout=await prepareTestCheckout(u,version,server,'paypal');const opened=await openPayPalCheckout(u,checkout.id,mock);
 await assert.rejects(capturePayPalCheckout({...u,userId:other},checkout.id,mock),/checkout_not_found/);
 await assert.rejects(capturePayPalCheckout(u,checkout.id,mock),/paypal_capture_not_complete/);
 const order=orders.get(opened.id);order.status='APPROVED';
 const paid=await capturePayPalCheckout(u,checkout.id,mock);assert.equal(paid.status,'settled');if(paid.status!=='settled')throw Error('not settled');assert.equal(captures,1);
 assert.equal((await capturePayPalCheckout(u,checkout.id,mock)).status,'duplicate');assert.equal(captures,1);
 const headers={'paypal-auth-algo':'SHA256withRSA','paypal-cert-url':'https://api.sandbox.paypal.com/v1/notifications/certs/CERT','paypal-transmission-id':'transmission','paypal-transmission-sig':'signature','paypal-transmission-time':new Date().toISOString()};
 const event=Buffer.from(JSON.stringify({event_type:'PAYMENT.CAPTURE.COMPLETED',resource:{id:'CAP'+opened.id,supplementary_data:{related_ids:{order_id:opened.id}}}}));
 verification='FAILURE';await assert.rejects(handlePayPalWebhook(credentials.merchant,event,headers,mock),/invalid_paypal_webhook/);verification='SUCCESS';
 assert.equal((await handlePayPalWebhook(credentials.merchant,event,headers,mock)).status,'duplicate');
 assert.equal((await q('SELECT count(*) FROM payment_transactions WHERE organisation_id=$1 AND seller_id=$2',[org,seller])).rows[0].count,'1');
 assert.equal((await resolveDesiredAccess(org,seller,paid.subscriptionId)).policy.enabled,true);
 console.log('PayPal sandbox ownership, capture, webhook verification and ledger checks passed');
}finally{await pool.end();}
