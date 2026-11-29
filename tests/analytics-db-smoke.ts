import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {sellerAnalytics,platformAnalytics} from '../packages/db/analytics.ts';
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),op=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
try{
 for(const [o,s] of [[A,sa],[B,sb]] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'An '+o.slice(0,4)]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);}
 await q('INSERT INTO users(id,email) VALUES($1,$2)',[op,op+'@example.test']);await q('INSERT INTO platform_operators(user_id) VALUES($1)',[op]);
 await q('SET session_replication_role=replica');
 const pay=(o:string,s:string,amount:number,cur:string,daysAgo:number)=>q("INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency,settled_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()-($9||' days')::interval)",[o,s,R(),R(),R(),'p_'+R(),amount,cur,daysAgo]);
 await pay(A,sa,600,'GBP',0);await pay(A,sa,400,'GBP',0);await pay(A,sa,900,'GBP',5);await pay(A,sa,2000,'USD',3);await pay(A,sa,700,'GBP',200);await pay(B,sb,99999,'GBP',0);
 const cust=R(),sub=R();await q("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,'jellyfin',$6,'paid',now()-interval '10 days',now()+interval '20 days',600,'GBP')",[A,sa,sub,cust,R(),R()]);
 await q("INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,now()-interval '10 days',now()+interval '20 days',600,'GBP')",[A,sa,R(),sub,R()]);
 // The same customer with two overlapping intervals still counts once per day.
 await q("INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) VALUES($1,$2,$3,$4,$5,now()-interval '3 days',now()+interval '5 days',100,'GBP')",[A,sa,R(),sub,R()]);
 await q('SET session_replication_role=DEFAULT');
 const a=await sellerAnalytics(A,sa,30);const gbp=a.revenue.find(r=>r.currency==='GBP')!;assert.equal(gbp.total,600+400+900,'tenant-scoped, window-limited, excludes other tenants');assert.equal(a.revenue.find(r=>r.currency==='USD')!.total,2000);assert.equal(a.revenue[0]!.currency,'USD','largest currency first');assert.equal(gbp.points.length,30);
 assert.equal(gbp.points.at(-1)!.value,1000,'today');assert.equal(a.active.length,30);assert.equal(a.active.at(-1)!.value,1);assert.equal(Math.max(...a.active.map(p=>p.value)),1,'overlapping paid intervals count a customer once');assert.equal(a.active[0]!.value,0);
 const b=await sellerAnalytics(B,sb,30);assert.equal(b.revenue[0]!.total,99999);assert.equal(b.active.every(p=>p.value===0),true);
 await assert.rejects(sellerAnalytics(A,sa,3),/invalid_period/);await assert.rejects(sellerAnalytics(A,sa,500),/invalid_period/);
 await assert.rejects(platformAnalytics(R()),/forbidden/);const pa=await platformAnalytics(op);assert.equal(pa.usage.length,60);assert.ok(Array.isArray(pa.revenue));
 console.log('Analytics scoping, windowing, currency separation and distinct-customer counting verified');
}finally{
 // Orphan fixtures were inserted with foreign keys disabled; remove them so later steps (backup and restore drills) see a consistent database.
 await q('SET session_replication_role=replica');for(const t of ['paid_value_intervals','commercial_subscriptions','payment_transactions'])await q('DELETE FROM '+t+' WHERE organisation_id=ANY($1::uuid[])',[[A,B]]);await q('SET session_replication_role=DEFAULT');
 await pool.end();}
