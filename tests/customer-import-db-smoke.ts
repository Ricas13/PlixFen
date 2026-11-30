import assert from 'node:assert/strict';
import {pool,migrate} from '../packages/db/connection.ts';
import {previewImport,runImport} from '../packages/db/customer-import.ts';
import {resolveDesiredAccess} from '../packages/db/operations.ts';
import {sellerGrowth} from '../packages/db/analytics.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();const q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);
const future=(d:number)=>new Date(Date.now()+d*86400000).toISOString().slice(0,10);
try{
 const csv=['email,name,expires',`new1@x.org,New One,${future(40)}`,`new2@x.org,New Two,${future(5)}`,'lapsed@x.org,Lapsed,2020-01-01','noend@x.org,No End,','bad-email,Bad,'+future(9),`NEW1@X.ORG,Dup,${future(9)}`].join('\n');
 // existing customer in the file is skipped, not duplicated
 await A.extraCustomer('new2@x.org','Already here');
 const pv=await previewImport(A.actor,csv);assert.deepEqual([pv.counts.total,pv.counts.errors,pv.counts.existing,pv.counts.toCreate],[6,2,1,3]);assert.ok(pv.rows.find(r=>r.email==='new2@x.org')!.exists);
 assert.equal((await q('SELECT count(*)::int AS n FROM customer_accounts WHERE organisation_id=$1',[A.org])).rows[0].n,2,'preview changes nothing');
 const r=await runImport(A.actor,csv,A.version,A.server);assert.deepEqual(r,{created:3,skippedExisting:1,withAccess:1,withoutAccess:2,skippedInvalid:2});
 const sub=(await q("SELECT s.id,s.state,s.period_end,s.price_minor FROM commercial_subscriptions s JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(s.organisation_id,s.seller_id,s.customer_id) WHERE c.organisation_id=$1 AND c.email='new1@x.org'",[A.org])).rows[0];
 assert.equal(sub.state,'paid');assert.equal(sub.price_minor,'0');assert.ok(Math.abs((new Date(sub.period_end).getTime()-Date.now())/86400000-41)<1.2,'ends on the imported date (end of that day)');
 assert.equal((await resolveDesiredAccess(A.org,A.seller,sub.id)).policy.enabled,true,'imported customers are provisioned like any other');
 assert.equal((await q("SELECT count(*)::int AS n FROM commercial_subscriptions s JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(s.organisation_id,s.seller_id,s.customer_id) WHERE c.organisation_id=$1 AND c.email IN ('lapsed@x.org','noend@x.org')",[A.org])).rows[0].n,0,'expired / undated customers get no access');
 assert.equal((await q("SELECT count(*)::int AS n FROM customer_accounts WHERE organisation_id=$1 AND email='new2@x.org'",[A.org])).rows[0].n,1,'existing customer not duplicated');
 const gr=await sellerGrowth(A.org,A.seller,'30d');assert.equal(gr.totals.paying,1,'imported paying customer counts as paying');assert.equal(gr.totals.revenue,0,'but imports are not income');assert.equal(gr.totals.sales,0,'and not a sale');
 // running it again changes nothing
 const again=await runImport(A.actor,csv,A.version,A.server);assert.equal(again.created,0);assert.equal(again.skippedExisting,4);
 // all or nothing on capacity: two more with access but room for one
 await q('UPDATE media_servers SET max_active_customers=3 WHERE organisation_id=$1 AND id=$2',[A.org,A.server]);
 await assert.rejects(runImport(A.actor,`email,expires\ncap1@x.org,${future(9)}\ncap2@x.org,${future(9)}\ncap3@x.org,${future(9)}`,A.version,A.server),/server_capacity_exhausted/);
 assert.equal((await q("SELECT count(*)::int AS n FROM customer_accounts WHERE organisation_id=$1 AND email LIKE 'cap%'",[A.org])).rows[0].n,0,'nothing imported when the server fills up');
 // customers without access need no plan; access without a plan is refused
 assert.equal((await runImport(A.actor,'email\nplain@x.org',  '', '')).withoutAccess,1);
 await assert.rejects(runImport(A.actor,`email,expires\nneedplan@x.org,${future(9)}`,'',''),/plan_required/);
 // safety
 await assert.rejects(runImport(A.actor,'',A.version,A.server),/import_empty/);await assert.rejects(runImport(A.actor,'name\nx',A.version,A.server),/import_no_email_column/);
 await assert.rejects(runImport({...A.actor,userId:A.cuser},csv,A.version,A.server),/forbidden/);await assert.rejects(previewImport({...A.actor,userId:A.cuser},csv),/forbidden/);
 await assert.rejects(runImport(B.actor,`email,expires\nx@x.org,${future(9)}`,A.version,A.server),/plan_not_available/,'another tenant\'s plan');
 assert.equal((await q('SELECT count(*)::int AS n FROM customer_accounts WHERE organisation_id=$1 AND email=$2',[B.org,'new1@x.org'])).rows[0].n,0,'nothing leaks across tenants');
 console.log('Customer import: preview, creation, existing and invalid rows, expiry dates, capacity rollback and isolation verified');
}finally{await A.cleanup();await B.cleanup();await pool.end();}
