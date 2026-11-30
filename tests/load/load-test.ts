// Load test: builds a scratch database with one very large seller (plus many small ones) and times the queries that grow with data.
//   npm run loadtest                      full size (about 100k customers, 300k payments, 500k audit and activity rows)
//   LOAD_SCALE=0.1 npm run loadtest      small (used in CI); add --enforce to fail when a query exceeds its budget
import {randomUUID} from 'node:crypto';
import pg from 'pg';
const scale=Math.max(0.01,Number(process.env.LOAD_SCALE??1)),enforce=process.argv.includes('--enforce');
const scratch='plixfen_load_'+randomUUID().replaceAll('-','').slice(0,10);
const admin=new pg.Client({database:'postgres'});await admin.connect();await admin.query('CREATE DATABASE '+scratch);
process.env.PGDATABASE=scratch;
const {pool,migrate,withSystem}=await import('../../packages/db/connection.ts');
const {sellerGrowth}=await import('../../packages/db/analytics.ts');
const {searchTenantAudit}=await import('../../packages/db/audit-search.ts');
const {searchActivity}=await import('../../packages/db/activity.ts');
const {renderMetrics}=await import('../../packages/db/metrics.ts');
const {customerAccess}=await import('../../packages/db/customer-access.ts');
const {activeDomainFor}=await import('../../packages/db/custom-domains.ts');
const q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const N=Math.round(100000*scale),SMALL=Math.round(200*scale)||2,EVENTS=Math.round(500000*scale);
const O=randomUUID(),S=randomUUID(),U=randomUUID(),V=randomUUID();
try{
 await migrate();
 const t0=Date.now();
 await q('SET session_replication_role=replica');
 await q('INSERT INTO organisations VALUES($1,$2)',[O,'Big']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[O,S]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[U,'big@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[O,S,U]);
 await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,billing,streams) VALUES($1,$2,$3,$4,1,'Standard','jellyfin',1000,'GBP',30,'recurring',2)",[O,S,randomUUID(),V]);
 // Small sellers (to make sure queries stay selective): one organisation each, a few customers and payments.
 await q(`INSERT INTO organisations SELECT gen_random_uuid(),'Small '||g FROM generate_series(1,$1) g`,[SMALL]);
 await q(`INSERT INTO sellers SELECT id,id,'admin' FROM organisations WHERE name LIKE 'Small %'`);
 await q(`INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name,created_at) SELECT o.id,o.id,gen_random_uuid(),gen_random_uuid()||'@s.test','c',now()-make_interval(days=>(random()*300)::int) FROM organisations o,generate_series(1,20) WHERE o.name LIKE 'Small %'`);
 await q(`INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name,created_at) SELECT $1,$2,gen_random_uuid(),gen_random_uuid()||'@b.test','c',now()-make_interval(days=>(random()*700)::int) FROM generate_series(1,$3)`,[O,S,N]);
 await q(`CREATE TEMP TABLE pay AS SELECT gen_random_uuid() AS sub,c.id AS customer,gen_random_uuid() AS payment,now()-make_interval(days=>g*30+(random()*5)::int) AS start FROM customer_accounts c,generate_series(0,2) g WHERE c.organisation_id=$1 AND (g=0 OR random()<0.7)`,[O]);
 await q(`INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) SELECT DISTINCT ON (sub) $1,$2,sub,customer,$3,'jellyfin',gen_random_uuid(),'paid',start,start+interval '30 days',1000,'GBP' FROM pay ORDER BY sub`,[O,S,V]);
 await q(`INSERT INTO paid_value_intervals(organisation_id,seller_id,id,subscription_id,payment_id,starts_at,ends_at,paid_minor,currency) SELECT $1,$2,gen_random_uuid(),sub,payment,start,start+interval '30 days',1000,'GBP' FROM pay`,[O,S]);
 await q(`INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency,settled_at) SELECT $1,$2,payment,gen_random_uuid(),gen_random_uuid(),'p_'||payment,1000,'GBP',start FROM pay`,[O,S]);
 await q(`INSERT INTO payment_refund_totals(organisation_id,seller_id,payment_id,external_charge_id,refunded_minor,updated_at) SELECT $1,$2,payment,'ch',500,start+interval '2 days' FROM pay WHERE random()<0.03`,[O,S]);
 await q(`INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata,created_at) SELECT $1,gen_random_uuid(),$2,(ARRAY['plan.created','auth.login','server.discovery_verified','stream.pause','email.test_ok'])[1+floor(random()*5)],'{}',now()-make_interval(days=>(random()*400)::int) FROM generate_series(1,$3)`,[O,U,EVENTS]);
 await q(`INSERT INTO portal_activity(organisation_id,id,seller_id,user_id,role,method,route,status,address,created_at) SELECT $1,gen_random_uuid(),$2,$3,'admin',(ARRAY['GET','POST'])[1+floor(random()*2)],(ARRAY['/','/plans','/customers','/growth','/streams'])[1+floor(random()*5)],200,'203.0.113.5',now()-make_interval(days=>(random()*90)::int) FROM generate_series(1,$4)`,[O,S,U,EVENTS]);
 await q('SET session_replication_role=DEFAULT');await q('ANALYZE');
 const counts=(await q("SELECT (SELECT count(*) FROM customer_accounts) c,(SELECT count(*) FROM payment_transactions) p,(SELECT count(*) FROM audit_events) a,(SELECT count(*) FROM portal_activity) act")).rows[0];
 console.log('Seeded in',((Date.now()-t0)/1000).toFixed(1)+'s:',JSON.stringify(counts));
 const results:{name:string;ms:number;budget:number}[]=[];
 const time=async(name:string,budget:number,fn:()=>Promise<unknown>)=>{await fn();const t=Date.now();await fn();const ms=Date.now()-t;results.push({name,ms,budget});};
 await time('growth 7d (big seller)',1500,()=>sellerGrowth(O,S,'7d'));await time('growth 30d (big seller)',2000,()=>sellerGrowth(O,S,'30d'));await time('growth 90d (big seller)',2500,()=>sellerGrowth(O,S,'90d'));await time('growth 12m (big seller)',4000,()=>sellerGrowth(O,S,'12m'));
 await time('audit search, newest 100',500,()=>searchTenantAudit(O,S,U,{}));await time('audit search, by action+dates',1500,()=>searchTenantAudit(O,S,U,{action:'plan',from:new Date(Date.now()-30*864e5).toISOString()}));
 await time('activity search, newest 100',500,()=>searchActivity(O,S,U,{}));await time('activity search, errors only',1500,()=>searchActivity(O,S,U,{errorsOnly:true}));await time('activity search, route filter',1500,()=>searchActivity(O,S,U,{route:'/pl'}));
 await time('metrics render',1500,()=>renderMetrics());await time('customer access lookup',300,()=>customerAccess(O,S,U));await time('custom domain host lookup',200,()=>activeDomainFor('nope.example.com'));
 await time('session lookup by token hash',100,()=>q("SELECT 1 FROM web_sessions WHERE token_hash='x' AND expires_at>now()"));
 let bad=0;console.log('\n'+'query'.padEnd(36)+'ms'.padStart(8)+'budget'.padStart(9));
 for(const r of results){const over=r.ms>r.budget;if(over)bad++;console.log(r.name.padEnd(36)+String(r.ms).padStart(8)+String(r.budget).padStart(9)+(over?'  OVER BUDGET':''));}
 if(enforce&&bad){console.error('\n'+bad+' queries exceeded their budget');process.exitCode=1;}
}finally{await pool.end();if(process.env.LOAD_KEEP){console.log('kept database',scratch);}else await admin.query('DROP DATABASE IF EXISTS '+scratch+' WITH (FORCE)');await admin.end();}
