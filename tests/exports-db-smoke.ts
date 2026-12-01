import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {runExport,datasetsFor,customerExport,datasets} from '../packages/db/exports.ts';
import {parseRange} from '../packages/domain/export-format.ts';
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),rs=R(),adminA=R(),adminB=R(),resA=R(),cust=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const S=(o:string,s:string,u:string,role:'admin'|'reseller')=>({organisationId:o,sellerId:s,userId:u,role});
const collect=async(s:any,key:string,range:any,fmt:'csv'|'json'='csv')=>{let out='';const n=await runExport(s,key,range,fmt,{write:async c=>{out+=c;}},{bom:false});return {n,out};};
const csvRows=(t:string)=>t.trim().split(/\r\n/).slice(1);
try{
 for(const [o,s,n] of [[A,sa,'A'],[B,sb,'B']] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Ex '+n]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);}
 await q("INSERT INTO sellers VALUES($1,$2,'reseller')",[A,rs]);
 for(const [u,o,s,r] of [[adminA,A,sa,'admin'],[adminB,B,sb,'admin'],[resA,A,rs,'reseller'],[cust,A,sa,'customer']] as const){await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@e.test']);await q('INSERT INTO memberships VALUES($1,$2,$3,$4)',[o,s,u,r]);}
 await q('SET session_replication_role=replica');
 const V=R();await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,billing,streams) VALUES($1,$2,$3,$4,1,'=Evil, \"Plan\"','jellyfin',1000,'GBP',30,'recurring',3)",[A,sa,R(),V]);
 const merchant=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,status) VALUES($1,$2,$3,'stripe','acct_'||replace($4::text,'-',''),'verified')",[A,sa,merchant,R()]);
 // 2,500 customers (more than one export page) for seller A, one for B; the first customer's name is a formula.
 await q("INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name,created_at) SELECT $1,$2,gen_random_uuid(),'c'||g||'@x.test',CASE WHEN g=1 THEN '=cmd|calc' ELSE 'Cust '||g END,'2026-01-01'::timestamptz+make_interval(mins=>g) FROM generate_series(1,2500) g",[A,sa]);
 await q("INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,'other@x.test','Other')",[B,sb,R()]);
 const c1=(await q("SELECT id FROM customer_accounts WHERE organisation_id=$1 AND email='c1@x.test'",[A])).rows[0].id;
 await q("INSERT INTO customer_user_links(organisation_id,seller_id,customer_id,user_id) VALUES($1,$2,$3,$4)",[A,sa,c1,cust]);
 const sub=R();await q("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,'jellyfin',$6,'paid','2026-02-01',now()+interval '10 days',1000,'GBP')",[A,sa,sub,c1,V,R()]);
 const pay=async(daysAgo:number,amount:number)=>{const ck=R(),p=R();await q("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,state,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,'stripe','Standard',$8,'GBP',30,'settled',now())",[A,sa,ck,c1,merchant,V,R(),amount]);
  await q("INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency,settled_at) VALUES($1,$2,$3,$4,$5,$6,$7,'GBP',now()-make_interval(days=>$8))",[A,sa,p,merchant,ck,'pi_'+p,amount,daysAgo]);return p;};
 const p1=await pay(40,1000);await pay(5,2000);
 await q("INSERT INTO payment_refund_totals(organisation_id,seller_id,payment_id,external_charge_id,refunded_minor) VALUES($1,$2,$3,'ch',250)",[A,sa,p1]);
 await q("INSERT INTO reseller_funding_purchases(organisation_id,seller_id,id,offer_id,merchant_seller_id,merchant_id,kind,amount,price_minor,currency,state,settled_at) VALUES($1,$2,$3,$4,$5,$6,'credits',10,500,'GBP','settled',now())",[A,rs,R(),R(),sa,merchant]);
 await q("INSERT INTO portal_activity(organisation_id,id,seller_id,user_id,role,method,route,status,address) VALUES($1,$2,$3,$4,'admin','GET','/plans',200,'203.0.113.1')",[A,R(),sa,adminA]);
 await q('SET session_replication_role=DEFAULT');
 const a=S(A,sa,adminA,'admin'),r=S(A,rs,resA,'reseller'),b=S(B,sb,adminB,'admin');
 // Customers: paging across >2000 rows, no duplicates or gaps, formula neutralised, only this seller.
 let c=await collect(a,'customers',{});assert.equal(c.n,2500);const lines=csvRows(c.out);assert.equal(lines.length,2500);assert.equal(new Set(lines.map(l=>l.split(',')[1])).size,2500,'no duplicate rows across pages');assert.ok(lines.some(l=>l.includes("'=cmd|calc")),'formula cell neutralised');assert.ok(!c.out.includes('other@x.test'));
 assert.equal((await collect(b,'customers',{})).n,1,'another seller sees only their own');assert.equal((await collect(r,'customers',{})).n,0);
 // JSON is valid and has the same rows.
 const j=await collect(a,'customers',parseRange('2026-01-01','2026-01-01'),'json');const parsed=JSON.parse(j.out);assert.equal(parsed.length,j.n);assert.ok(j.n>0&&j.n<2500,'date range filters');assert.ok(parsed.every((x:any)=>x.created.startsWith('2026-01-01')));
 // Transactions: refunds and net, plan name with formula characters, range.
 const tx=await collect(a,'transactions',{});assert.equal(tx.n,2);const rows=tx.out.trim().split(/\r\n/);assert.match(rows[0]!,/^date,payment_id,processor,processor_payment_id,customer_email,plan,amount,currency,refunded,net$/);assert.match(rows[1]!,/,stripe,pi_.*,c1@x.test,Standard,10,GBP,2.5,7.5$/);assert.match(rows[2]!,/,20,GBP,0,20$/);
 const recent=await collect(a,'transactions',{from:new Date(Date.now()-10*864e5)});assert.equal(recent.n,1);
 const subs=await collect(a,'subscriptions',{});assert.equal(subs.n,1);assert.ok(subs.out.includes('"\'=Evil, ""Plan"""'),'plan name is quoted and neutralised');
 // Wholesale shows both sides.
 assert.match((await collect(r,'wholesale',{})).out,/,bought,credits,10,5,GBP/);assert.match((await collect(a,'wholesale',{})).out,/,sold,credits,10,5,GBP/);
 // Roles: resellers cannot export activity or audit; unknown datasets fail; customers have no staff exports.
 await assert.rejects(collect(r,'activity',{}),/dataset_not_found/);await assert.rejects(collect(r,'audit',{}),/dataset_not_found/);await assert.rejects(collect(a,'nope',{}),/dataset_not_found/);
 await assert.rejects(runExport({...a,userId:cust} as any,'customers',{},'csv',{write:async()=>{}}),/forbidden/);assert.deepEqual(datasetsFor('reseller').map(d=>d.key),['transactions','customers','subscriptions','payment_repairs','disputes','wholesale']);assert.equal(datasetsFor('admin').length,datasets.length);
 assert.equal((await collect(a,'activity',{})).n,1);assert.ok((await collect(a,'audit',{})).n>=1);
 // Every export is audited with counts and range but no data.
 const audit=(await q("SELECT metadata FROM audit_events WHERE organisation_id=$1 AND action='export.created' ORDER BY created_at",[A])).rows.map(x=>x.metadata);assert.ok(audit.some(x=>x.dataset==='customers'&&x.rows===2500&&x.format==='csv'));assert.ok(!JSON.stringify(audit).includes('c1@x.test'));
 // Rate limit: at most 20 exports per hour per seller.
 await q("DELETE FROM rate_limits WHERE key=$1",['export:'+A+':'+sa]);let hits=0;for(let i=0;i<25;i++){try{await collect(a,'subscriptions',{});hits++;}catch(e){assert.match(String((e as Error).message),/rate_limited/);break;}}assert.equal(hits,20);
 // A customer's own data only.
 const mine=await customerExport(A,sa,cust);assert.equal(mine.account.email,cust+'@e.test');assert.equal(mine.payments.length,2);assert.equal(mine.subscriptions.length,1);assert.ok(!JSON.stringify(mine).includes('other@x.test')&&!JSON.stringify(mine).includes('c2@x.test'));
 await assert.rejects(customerExport(A,sa,adminA),/forbidden/);await assert.rejects(customerExport(B,sb,cust),/forbidden/);
 console.log('Exports: paging, scoping, ranges, formats, formula safety, roles, audit, rate limit and customer self-export verified');
}finally{
 // Fixtures were inserted with foreign keys disabled; remove them so the backup/restore drill later sees a consistent database.
 await q("DELETE FROM rate_limits WHERE key LIKE 'export:%'");await q('SET session_replication_role=replica');
 for(const t of ['payment_refund_totals','payment_transactions','checkout_intents','commercial_subscriptions','customer_user_links','customer_accounts','reseller_funding_purchases','portal_activity','merchant_accounts','plan_versions'])await q('DELETE FROM '+t+' WHERE organisation_id=ANY($1::uuid[])',[[A,B]]);
 await q('SET session_replication_role=DEFAULT');await pool.end();}
