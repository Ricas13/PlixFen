import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {prepareTestCheckout,prepareTestExtension,openTestCheckout,settleStripeTestWebhook} from '../packages/db/payments.ts';
import {publishVersion} from '../packages/db/storefront.ts';
import {changePlan} from '../packages/db/plan-changes.ts';
import {creditBalance,customerCredits} from '../packages/db/customer-credit.ts';
await migrate();
const R=()=>randomUUID(),org=R(),seller=R(),admin=R(),user=R(),customer=R(),server=R(),g1=R(),g2=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const a={organisationId:org,sellerId:seller,userId:admin,role:'admin'},u={organisationId:org,sellerId:seller,userId:user};
const secret='whsec_test_'+R().replaceAll('-',''),account='acct_'+R().replaceAll('-','').slice(0,14),now0=Math.floor(Date.now()/1000);
const signed=(v:unknown)=>{const raw=Buffer.from(JSON.stringify(v));return {raw,signature:'t='+now0+',v1='+createHmac('sha256',secret).update(now0+'.').update(raw).digest('hex')};};
const plan=async(name:string,price:number,streams:number,groups:string[])=>{const p=R(),v=R();await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[org,seller,p]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,$5,'silo',$6,'GBP',30,$7,'one_time')",[org,seller,p,v,name,price,streams]);await q("INSERT INTO plan_servers VALUES($1,$2,$3,$4,'silo')",[org,seller,v,server]);for(const g of groups)await q('INSERT INTO plan_libraries VALUES($1,$2,$3,$4)',[org,seller,v,g]);await publishVersion(a,v);return v;};
const pay=async(quote:{id:string;amountMinor:number})=>{const s=await openTestCheckout(u,quote.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+quote.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));
 const e=signed({id:'evt_'+quote.id.replaceAll('-',''),type:'checkout.session.completed',account,livemode:false,data:{object:{id:s.id,mode:'payment',livemode:false,payment_status:'paid',payment_intent:'pi_'+quote.id.replaceAll('-',''),amount_total:quote.amountMinor,currency:'gbp',metadata:{plixfen_checkout:quote.id}}}});const r=await settleStripeTestWebhook(e.raw,e.signature,secret,now0);assert.equal(r.status,'settled');return (r as any).subscriptionId as string;};
try{
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'Credit']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);
 for(const id of [admin,user])await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin'),($1,$2,$4,'customer')",[org,seller,admin,user]);
 await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,seller,customer,user+'@example.test','Fixture']);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org,seller,customer,user]);
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only) VALUES($1,$2,'silo','L',true,true,now(),10,true)",[org,server]);
 for(const [g,n] of [[g1,'Movies'],[g2,'4K']] as const){await q('INSERT INTO library_groups VALUES($1,$2,$3)',[org,g,n]);await q("INSERT INTO discovered_libraries(organisation_id,server_id,external_id,name) VALUES($1,$2,$3,$4)",[org,server,'lib-'+n,n]);await q('INSERT INTO library_mappings VALUES($1,$2,$3,$4)',[org,server,g,'lib-'+n]);}
 await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[org,seller,R(),account]);
 const vE=await plan('Standard',600,2,[g1]),vF=await plan('Plus (cheaper, more streams)',300,3,[g1,g2]),vG=await plan('Max',250,4,[g1,g2]);
 const sub=await pay(await prepareTestCheckout(u,vE,server));
 // Upgrade whose new price is lower for the remaining time: applied immediately, unused value becomes credit.
 const r=await changePlan(u,sub,vF);assert.equal(r.applied,true);if(!r.applied)throw Error('x');
 assert.ok(r.creditedMinor>=290&&r.creditedMinor<=300,'credit is the unused value ('+r.creditedMinor+')');assert.equal(r.waivedMinor,0);
 assert.equal((await q('SELECT version_id FROM commercial_subscriptions WHERE id=$1',[sub])).rows[0].version_id,vF);
 const bal0=await creditBalance(pool,org,seller,customer,'GBP');assert.equal(bal0,BigInt(r.creditedMinor));assert.deepEqual(await customerCredits(org,seller,user),[{currency:'GBP',amountMinor:r.creditedMinor}]);
 // No double counting: a further immediate upgrade in the same paid period is refused.
 await assert.rejects(changePlan(u,sub,vG),/change_ineligible/);
 assert.equal((await q("SELECT count(*)::int AS n FROM customer_value_credits WHERE source_subscription_id=$1",[sub])).rows[0].n,1);
 // Credit is applied to the next purchase down to the processor minimum; the rest stays; abandoned checkouts release it.
 const ext=await prepareTestExtension(u,sub);assert.equal(ext.amountMinor,50,'300 minus 250 credit (floor 50)');
 assert.equal(await creditBalance(pool,org,seller,customer,'GBP'),bal0-250n);
 await q("UPDATE checkout_intents SET expires_at=now()-interval '1 minute' WHERE id=$1",[ext.id]);assert.equal(await creditBalance(pool,org,seller,customer,'GBP'),bal0,'expired checkout releases the credit');
 const ext2=await prepareTestExtension(u,sub);assert.equal(ext2.amountMinor,50);assert.equal(await pay(ext2),sub);
 assert.equal(await creditBalance(pool,org,seller,customer,'GBP'),bal0-250n,'settled purchase consumed the credit');
 assert.equal((await q("SELECT paid_minor FROM paid_value_intervals WHERE subscription_id=$1 ORDER BY starts_at DESC LIMIT 1",[sub])).rows[0].paid_minor,'50','only real money is recorded as paid value');
 // Credits are append-only and tied to this customer.
 await assert.rejects(q("INSERT INTO customer_value_credits(organisation_id,seller_id,id,customer_id,currency,amount_minor,reason,source_subscription_id) VALUES($1,$2,$3,$4,'GBP',0,'x',$5)",[org,seller,R(),customer,sub]),/violates check/);
 console.log('Customer credit: unused value preserved, no double counting, floor-limited application, expiry release and settlement verified');
}finally{await pool.end();}
