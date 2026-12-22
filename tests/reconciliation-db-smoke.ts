import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {reconcileMerchant,openFindings,acknowledgeFinding} from '../packages/db/reconciliation.ts';
await migrate();
const org=randomUUID(),seller=randomUUID(),admin=randomUUID(),other=randomUUID(),merchant=randomUUID(),account='acct_'+merchant.replaceAll('-','').slice(0,12);
const q=(s:string,a:unknown[]=[])=>pool.query(s,a);
let listing:any[]=[];let calls=0;
const mock:typeof fetch=async(input,init)=>{calls++;const u=new URL(String(input));assert.equal(u.origin+u.pathname,'https://api.stripe.com/v1/payment_intents');const h=new Headers(init?.headers);assert.equal(h.get('Stripe-Account'),account);assert.match(h.get('Authorization')!,/^Bearer sk_test_/);return Response.json({data:listing,has_more:false});};
const pi=(id:string,amount:number,refunded=0,status='succeeded')=>({metadata:{plixfen_checkout:'x'},id,status,amount_received:amount,currency:'gbp',latest_charge:{amount_refunded:refunded}});
async function internal(id:string,amount:number,refunded=0){
 const sub=randomUUID(),co=randomUUID(),pay=randomUUID(),cust=randomUUID(),email=randomUUID()+'@example.test';
 await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,seller,cust,email,'C']);
 await q("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,state,expires_at,billing_mode) VALUES($1,$2,$3,$4,$5,$6,$7,'silo','x',$8,'GBP',30,'settled',now(),'one_time')",[org,seller,co,cust,merchant,planVersion,server,amount]);
 await q('INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[org,seller,pay,merchant,co,id,amount,'GBP']);
 if(refunded)await q('INSERT INTO payment_refund_totals(organisation_id,seller_id,payment_id,external_charge_id,refunded_minor) VALUES($1,$2,$3,$4,$5)',[org,seller,pay,'ch_x',refunded]);
}
const server=randomUUID(),plan=randomUUID(),planVersion=randomUUID();
try{
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'Reconciliation']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);
 await q('INSERT INTO users(id,email) VALUES($1,$2),($3,$4)',[admin,admin+'@example.test',other,other+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[org,seller,admin]);
 await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[org,seller,merchant,account]);
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only) VALUES($1,$2,'silo','L',true,true,now(),10,true)",[org,server]);
 await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[org,seller,plan]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,'P','silo',600,'GBP',30,2,'one_time')",[org,seller,plan,planVersion]);
 await internal('pi_ok',600);await internal('pi_refund',600,0);await internal('pi_gone',600);await internal('pi_amount',600);
 listing=[pi('pi_ok',600),pi('pi_refund',600,250),pi('pi_amount',650),pi('pi_foreign',900),pi('pi_failed',600,0,'requires_payment_method')];
 const run=await reconcileMerchant({organisation_id:org,seller_id:seller,id:merchant,provider:'stripe',external_account_id:account},new Date(Date.now()-86400000),{stripeKey:'sk_test_123',fetcher:mock});
 assert.deepEqual(run.findings.map(f=>f.kind+':'+f.externalId).sort(),['amount_mismatch:pi_amount','missing_at_processor:pi_gone','missing_internal:pi_foreign','refund_mismatch:pi_refund']);
 const stored=await openFindings(org);assert.equal(stored.length,4);
 // Re-running the same window does not duplicate open findings.
 await reconcileMerchant({organisation_id:org,seller_id:seller,id:merchant,provider:'stripe',external_account_id:account},new Date(Date.now()-86400000),{stripeKey:'sk_test_123',fetcher:mock});assert.equal((await openFindings(org)).length,4);
 // Tenant boundary and live-key refusal.
 await assert.rejects(acknowledgeFinding({organisationId:org,userId:other},stored[0].id),/forbidden/);await assert.rejects(acknowledgeFinding({organisationId:randomUUID(),userId:admin},stored[0].id),/forbidden/);
 await acknowledgeFinding({organisationId:org,userId:admin},stored[0].id);assert.equal((await openFindings(org)).length,3);await assert.rejects(acknowledgeFinding({organisationId:org,userId:admin},stored[0].id),/finding_not_found/);
 await assert.rejects(reconcileMerchant({organisation_id:org,seller_id:seller,id:merchant,provider:'stripe',external_account_id:account},new Date(),{stripeKey:'sk_live_x',fetcher:mock}),/invalid_reconciliation_config/);
 assert.equal((await q("SELECT count(*) FROM reconciliation_runs WHERE organisation_id=$1 AND state='failed'",[org])).rows[0].count,'1');
 // Provider outage leaves a failed run and no partial findings.
 const before=(await openFindings(org)).length;await assert.rejects(reconcileMerchant({organisation_id:org,seller_id:seller,id:merchant,provider:'stripe',external_account_id:account},new Date(),{stripeKey:'sk_test_123',fetcher:async()=>new Response('x',{status:500})}),/reconciliation_provider_error/);assert.equal((await openFindings(org)).length,before);
 console.log('Financial reconciliation findings, idempotency, authorisation and failure handling verified');
}finally{await pool.end();}
