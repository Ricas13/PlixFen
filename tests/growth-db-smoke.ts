import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {sellerGrowth} from '../packages/db/analytics.ts';
import {customerAccess} from '../packages/db/customer-access.ts';
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),pa=R(),va=R(),srv=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
try{
 for(const [o,s] of [[A,sa],[B,sb]] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Gr '+o.slice(0,4)]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);}
 const empty=await sellerGrowth(A,sa,'30d');assert.equal(empty.customers.length,30);assert.equal(empty.currency,null);assert.deepEqual([empty.totals.customers,empty.totals.paying,empty.totals.profit],[0,0,0]);
 await q('SET session_replication_role=replica');
 await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,billing,streams) VALUES($1,$2,$3,$4,1,'Standard','jellyfin',1000,'GBP',30,'recurring',3)",[A,sa,pa,va]);
 const cust=async(o:string,s:string,daysAgo:number)=>{const c=R();await q("INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name,created_at) VALUES($1,$2,$3,$4,'C',now()-($5||' days')::interval)",[o,s,c,c+'@e.test',daysAgo]);return c;};
 const c1=await cust(A,sa,20),c2=await cust(A,sa,3);await cust(B,sb,2);
 const paid=async(c:string,daysAgo:number,amount:number)=>{const sub=R(),pay=R();await q("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,'jellyfin',$6,'paid',now()-($7||' days')::interval,now()-($7||' days')::interval+interval '30 days',$8,'GBP')",[A,sa,sub,c,va,srv,daysAgo,amount]);
  await q("INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,now()-($6||' days')::interval,now()-($6||' days')::interval+interval '30 days',$7,'GBP')",[A,sa,R(),sub,pay,daysAgo,amount]);
  await q("INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency,settled_at) VALUES($1,$2,$3,$4,$5,$6,$7,'GBP',now()-($8||' days')::interval)",[A,sa,pay,R(),R(),'p_'+pay,amount,daysAgo]);return pay;};
 const p1=await paid(c1,10,1000);await paid(c2,2,1000);
 await q("INSERT INTO payment_refund_totals(organisation_id,seller_id,payment_id,external_charge_id,refunded_minor,updated_at) VALUES($1,$2,$3,'ch',300,now()-interval '1 day')",[A,sa,p1]);
 // Wholesale: this seller bought 200 (cost) from another seller and sold 500 to a reseller (income).
 const wh=(seller:string,merchantSeller:string,price:number)=>q("INSERT INTO reseller_funding_purchases(organisation_id,seller_id,id,offer_id,merchant_seller_id,merchant_id,kind,amount,price_minor,currency,state,settled_at) VALUES($1,$2,$3,$4,$5,$6,'credits',10,$7,'GBP','settled',now()-interval '1 day')",[A,seller,R(),R(),merchantSeller,R(),price]);
 await wh(sa,R(),200);await wh(R(),sa,500);
 await q('SET session_replication_role=DEFAULT');
 const g=await sellerGrowth(A,sa,'30d');
 assert.equal(g.totals.customers,2);assert.equal(g.customers.at(-1)!.value,2);assert.equal(g.customers.find(p=>p.value===1)!==undefined,true,'growth over time');
 assert.deepEqual([g.totals.paying,g.totals.streams],[2,6],'two paying customers on a 3-stream plan');assert.equal(g.currency,'GBP');
 assert.equal(g.totals.sales,2);assert.equal(g.topPlans[0]!.name,'Standard');assert.equal(g.topPlans[0]!.sales,2);
 assert.equal(g.totals.revenue,2000+500,'payments plus wholesale sold');assert.equal(g.totals.profit,2000+500-300-200,'minus refunds and wholesale bought');
 // Joined and left, and what each total is compared with. Every joined − left must add up to the change in paying customers.
 assert.deepEqual([g.totals.joined,g.totals.left,g.before.paying,g.before.customers,g.before.profit],[2,0,0,0,0]);
 {const C=R(),sc=R();await q('INSERT INTO organisations VALUES($1,$2)',[C,'Gr flow']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[C,sc]);
  try{await q('SET session_replication_role=replica');
   const buy=async(c:string,from:number,days:number,amount:number)=>{const sub=R(),pay=R(),pv=R();await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,billing,streams) VALUES($1,$2,$3,$4,1,'P','jellyfin',1000,'GBP',30,'recurring',1)",[C,sc,R(),pv]);
    await q("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,'jellyfin',$6,'paid',now()-$7::int*interval '1 day',now()-$7::int*interval '1 day'+$8::int*interval '1 day',$9,'GBP')",[C,sc,sub,c,pv,srv,from,days,amount]);
    await q("INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,now()-$6::int*interval '1 day',now()-$6::int*interval '1 day'+$7::int*interval '1 day',$8,'GBP')",[C,sc,R(),sub,pay,from,days,amount]);
    await q("INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency,settled_at) VALUES($1,$2,$3,$4,$5,$6,$7,'GBP',now()-$8::int*interval '1 day')",[C,sc,pay,R(),R(),'p_'+pay,amount,from]);};
   const stay=await cust(C,sc,50),gone=await cust(C,sc,50),fresh=await cust(C,sc,5);
   await buy(stay,45,30,1000);await buy(stay,15,30,1000); // renews on time, on a new subscription: neither joined nor left
   await buy(gone,40,30,1000);                            // stops 10 days ago
   await buy(fresh,5,30,500);
   await q('SET session_replication_role=DEFAULT');
   const f=await sellerGrowth(C,sc,'30d');assert.deepEqual([f.totals.joined,f.totals.left,f.before.paying,f.totals.paying],[1,1,2,2],'one joined, one left, and an on-time renewal is neither');
   assert.deepEqual([f.before.customers,f.totals.customers],[2,3]);assert.deepEqual([f.before.profit,f.totals.profit],[2000,1500],'profit against the 30 days before');
   for(const r of ['7d','30d','90d','12m'] as const){const x=await sellerGrowth(C,sc,r);assert.equal(x.totals.joined-x.totals.left,x.totals.paying-x.before.paying,r+' adds up');x.paying.forEach((p,i)=>assert.equal(x.joined[i]!.value-x.left[i]!.value,p.value-(i?x.paying[i-1]!.value:x.before.paying),r+' bucket '+i));}
   // All income stopped: the fall is still shown, in the currency it used to come in.
   await q('SET session_replication_role=replica');await q("UPDATE payment_transactions SET settled_at=settled_at-interval '16 days' WHERE organisation_id=$1 AND settled_at>now()-interval '30 days'",[C]);await q('SET session_replication_role=DEFAULT');
   const z=await sellerGrowth(C,sc,'7d');assert.deepEqual([z.currency,z.currencyFromBefore,z.totals.profit],[null,false,0]);
   const old=await sellerGrowth(C,sc,'30d');assert.equal(old.currencyFromBefore,false);
   await q('SET session_replication_role=replica');await q("UPDATE payment_transactions SET settled_at=now()-interval '10 days' WHERE organisation_id=$1",[C]);await q('SET session_replication_role=DEFAULT');
   const fell=await sellerGrowth(C,sc,'7d');assert.deepEqual([fell.currency,fell.currencyFromBefore,fell.totals.profit,fell.before.profit],['GBP',true,0,3500]);
  }finally{await q('SET session_replication_role=replica');for(const t of ['paid_value_intervals','commercial_subscriptions','payment_transactions','plan_versions','customer_accounts'])await q('DELETE FROM '+t+' WHERE organisation_id=$1',[C]);await q('SET session_replication_role=DEFAULT');}}
 const g7=await sellerGrowth(A,sa,'7d');assert.equal(g7.customers.length,7);assert.equal(g7.totals.sales,1,'only the purchase inside 7 days');const g12=await sellerGrowth(A,sa,'12m');assert.equal(g12.customers.length,12);assert.equal(g12.totals.customers,2);const g90=await sellerGrowth(A,sa,'90d');assert.equal(g90.customers.length,13);
 const other=await sellerGrowth(B,sb,'30d');assert.deepEqual([other.totals.customers,other.totals.paying,other.totals.profit],[1,0,0],'another seller sees only their own');
 await assert.rejects(sellerGrowth(A,sa,'1y' as never),/invalid_range/);
 // Customer access summary: plain plan facts for the signed-in customer only.
 {const u=R(),u2=R(),lib=R();await q('INSERT INTO users(id,email) VALUES($1,$2),($3,$4)',[u,u+'@e.test',u2,u2+'@e.test']);
  await q('SET session_replication_role=replica');await q('INSERT INTO customer_user_links(organisation_id,seller_id,customer_id,user_id) VALUES($1,$2,$3,$4)',[A,sa,c1,u]);await q('INSERT INTO customer_user_links(organisation_id,seller_id,customer_id,user_id) VALUES($1,$2,$3,$4)',[A,sa,R(),u2]);
  await q("INSERT INTO library_groups VALUES($1,$2,'Movies')",[A,lib]);await q('INSERT INTO plan_libraries(organisation_id,seller_id,version_id,group_id) VALUES($1,$2,$3,$4)',[A,sa,va,lib]);
  await q("UPDATE commercial_subscriptions SET period_end=now()+interval '12 days' WHERE customer_id=$1",[c1]);await q('SET session_replication_role=DEFAULT');
  const a=await customerAccess(A,sa,u);assert.deepEqual([a!.name,a!.streams,a!.libs,a!.state],['Standard',3,['Movies'],'paid']);assert.equal(await customerAccess(A,sa,u2),null,'a customer without a plan has no access');assert.equal(await customerAccess(B,sb,u),null,'scoped to the workspace');}

 console.log('Growth analytics: customers, paying, streams, plan sales, profit with refunds and wholesale, ranges and scoping verified');
}finally{
 await q('SET session_replication_role=replica');for(const t of ['plan_libraries','library_groups','customer_user_links','reseller_funding_purchases','payment_refund_totals','paid_value_intervals','commercial_subscriptions','payment_transactions','plan_versions'])await q('DELETE FROM '+t+' WHERE organisation_id=ANY($1::uuid[])',[[A,B]]);await q('SET session_replication_role=DEFAULT');await pool.end();}
