import assert from 'node:assert/strict';
import {pool,migrate} from '../packages/db/connection.ts';
import {grantAccess,voidGrant,listGrants,grantOptions} from '../packages/db/manual-access.ts';
import {sellerGrowth} from '../packages/db/analytics.ts';
import {resolveDesiredAccess} from '../packages/db/operations.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();const q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);
const input=(t:typeof A,over:Record<string,string>={})=>({customerId:t.customer,versionId:t.version,serverId:t.server,days:'30',kind:'comp',method:'',amount:'',currency:'',note:'',...over});
try{
 const opts=await grantOptions(A.actor);assert.equal(opts.length,1);assert.match(opts[0]!.label,/Standard HD · London/);
 // ---- cash payment: a normal subscription, provisioned like any paid one
 const g1=await grantAccess(A.actor,input(A,{days:'30',kind:'payment',method:'cash',amount:'12.50',currency:'GBP',note:'paid in person'}));
 const s1=(await q('SELECT state,period_end,price_minor FROM commercial_subscriptions WHERE id=$1',[g1.subscriptionId])).rows[0];assert.equal(s1.state,'paid');assert.equal(s1.price_minor,'600','the contract keeps the plan price');assert.equal((await q('SELECT amount_minor::text AS a FROM manual_grants WHERE subscription_id=$1 AND kind=$2',[g1.subscriptionId,'payment'])).rows[0].a,'1250','the amount actually received is in the ledger');
 const days=(new Date(s1.period_end).getTime()-Date.now())/86400000;assert.ok(days>29.9&&days<30.1,'30 days from now');
 assert.equal((await resolveDesiredAccess(A.org,A.seller,g1.subscriptionId)).policy.enabled,true,'access is switched on');
 assert.equal((await q("SELECT count(*)::int AS n FROM provider_jobs WHERE organisation_id=$1 AND operation_key LIKE 'manual-grant:%'",[A.org])).rows[0].n,1,'a provisioning job is queued');
 // ---- free days added later go on to the same subscription instead of starting another
 const g2=await grantAccess(A.actor,input(A,{days:'10',note:'friend'}));
 assert.equal(g2.subscriptionId,g1.subscriptionId);const s2=(await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[g1.subscriptionId])).rows[0];
 assert.ok(Math.abs((new Date(s2.period_end).getTime()-new Date(s1.period_end).getTime())/86400000-10)<0.01,'10 more days on top');
 assert.equal((await q('SELECT count(*)::int AS n FROM commercial_subscriptions WHERE organisation_id=$1 AND customer_id=$2',[A.org,A.customer])).rows[0].n,1);
 // ---- money and "paying" figures: cash counts, free access does not
 let gr=await sellerGrowth(A.org,A.seller,'30d');assert.equal(gr.currency,'GBP');assert.equal(gr.totals.revenue,1250,'manual payment counts as money in');assert.equal(gr.totals.profit,1250);assert.equal(gr.totals.paying,1,'one paying customer');assert.ok(gr.totals.sales>=1);
 const comp=await A.extraCustomer('comp@fx.test');await grantAccess(A.actor,input(A,{customerId:comp,days:'5'}));gr=await sellerGrowth(A.org,A.seller,'30d');assert.equal(gr.totals.paying,1,'free access is not "paying"');assert.equal(gr.totals.revenue,1250);
 const rows=await listGrants(A.actor);assert.equal(rows.length,3);assert.equal(rows[0]!.kind,'comp');assert.ok(rows.some(r=>r.kind==='payment'&&r.amountMinor===1250&&r.method==='cash'));
 // ---- void: only the latest grant on a subscription, and it takes its days (and money) back
 await assert.rejects(voidGrant(A.actor,g1.id),/grant_not_latest/,'the older grant cannot be voided first');
 await voidGrant(A.actor,g2.id);const s3=(await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[g1.subscriptionId])).rows[0];assert.ok(Math.abs(new Date(s3.period_end).getTime()-new Date(s1.period_end).getTime())<2000,'the free days came off');
 await assert.rejects(voidGrant(A.actor,g2.id),/grant_not_found/,'void once only');
 await voidGrant(A.actor,g1.id);assert.equal((await q('SELECT state FROM commercial_subscriptions WHERE id=$1',[g1.subscriptionId])).rows[0].state,'expired','nothing left: expired');
 gr=await sellerGrowth(A.org,A.seller,'30d');assert.equal(gr.totals.revenue,0,'voided money drops out');assert.equal(gr.totals.paying,0);
 // ---- validation
 for(const [over,err] of [[{days:'0'},/invalid_days/],[{days:'3651'},/invalid_days/],[{days:'abc'},/invalid_days/],[{kind:'gift'},/invalid_form/],[{kind:'payment',method:'barter',amount:'5',currency:'GBP'},/invalid_form/],[{kind:'payment',method:'cash',amount:'-5',currency:'GBP'},/invalid_amount/],[{kind:'payment',method:'cash',amount:'5',currency:'XXX'},/invalid_form/],[{note:'x'.repeat(201)},/invalid_form/]] as const)
  await assert.rejects(grantAccess(A.actor,input(A,over as any)),err,JSON.stringify(over));
 // ---- tenant isolation and roles
 await assert.rejects(grantAccess(B.actor,input(B,{customerId:A.customer})),/customer_not_found/,'another tenant\'s customer');
 await assert.rejects(grantAccess(B.actor,input(B,{versionId:A.version})),/plan_not_available/,'another tenant\'s plan');
 await assert.rejects(grantAccess({...A.actor,userId:A.cuser},input(A)),/forbidden/,'customers cannot grant');
 await assert.rejects(voidGrant(B.actor,g1.id),/grant_not_found/,'another tenant cannot void');
 // ---- capacity is enforced like for any customer
 await q('UPDATE media_servers SET max_active_customers=1 WHERE organisation_id=$1 AND id=$2',[A.org,A.server]);const other=await A.extraCustomer('full@fx.test');
 await assert.rejects(grantAccess(A.actor,input(A,{customerId:other})),/server_capacity_exhausted/);
 console.log('Manual access, manual payments, voiding, money figures and isolation verified');
}finally{await A.cleanup();await B.cleanup();await pool.end();}
