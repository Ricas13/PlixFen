// Fills a FRESH database through the application's own code with data in every table added in this release, for a backup / restore rehearsal.
// Never cleans up: run it against a throwaway database (PGDATABASE=...), then dump and restore that database.
import {randomUUID,randomBytes,createHmac} from 'node:crypto';
import {pool,migrate} from '../../packages/db/connection.ts';
import {mkTenant} from '../support/tenant.ts';
import {grantAccess} from '../../packages/db/manual-access.ts';
import {addExpense} from '../../packages/db/expenses.ts';
import {runImport} from '../../packages/db/customer-import.ts';
import {saveTerms,acceptCurrentTerms} from '../../packages/db/terms.ts';
import {startImpersonation} from '../../packages/db/impersonation.ts';
import {prepareTestCheckout,openTestCheckout,settleStripeTestWebhook} from '../../packages/db/payments.ts';
import {digest} from '../../packages/domain/passwords.ts';
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const T=await mkTenant(q);
const secret='whsec_test_'+R().replaceAll('-',''),account='acct_'+R().replaceAll('-','').slice(0,14),now0=Math.floor(Date.now()/1000);
const signed=(v:unknown)=>{const raw=Buffer.from(JSON.stringify(v));return {raw,signature:'t='+now0+',v1='+createHmac('sha256',secret).update(now0+'.').update(raw).digest('hex')};};
await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[T.org,T.seller,R(),account]);
// manual grants (free + cash), expense, import, terms
await grantAccess(T.actor,{customerId:T.customer,versionId:T.version,serverId:T.server,days:'30',kind:'payment',method:'cash',amount:'12.50',currency:'GBP',note:'rehearsal'});
await addExpense(T.actor,{date:new Date().toISOString().slice(0,10),category:'servers',description:'Hosting',amount:'25.00',currency:'GBP'});
await runImport(T.actor,'email,name,expires\nimp1@rehearsal.test,Imp One,'+new Date(Date.now()+40*86400000).toISOString().slice(0,10)+'\nimp2@rehearsal.test,Imp Two,',T.version,T.server);
await saveTerms(T.actor,{termsUrl:'https://shop.test/terms',privacyUrl:'https://shop.test/privacy'});await acceptCurrentTerms(T.org,T.seller,T.cuser);
// a real payment, a dispute on it, an unmatched payment (repair list), a double payment
const u={organisationId:T.org,sellerId:T.seller,userId:T.cuser};const quote=await prepareTestCheckout(u,T.version,T.server);
const sess=await openTestCheckout(u,quote.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+quote.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));
const pi='pi_'+quote.id.replaceAll('-','');const ev=(id:string,type:string,obj:Record<string,unknown>)=>{const e=signed({id,type,account,livemode:false,data:{object:obj}});return settleStripeTestWebhook(e.raw,e.signature,secret,now0);};
await ev('evt_r1','checkout.session.completed',{id:sess.id,mode:'payment',livemode:false,payment_status:'paid',payment_intent:pi,amount_total:600,currency:'gbp',metadata:{plixfen_checkout:quote.id}});
await ev('evt_r2','charge.dispute.created',{id:'dp_rehearsal1',amount:600,currency:'gbp',payment_intent:pi,reason:'fraudulent',status:'needs_response',livemode:false,evidence_details:{due_by:now0+86400*7}});
await ev('evt_r3','checkout.session.completed',{id:'cs_test_unknown',mode:'payment',livemode:false,payment_status:'paid',payment_intent:'pi_unmatched_rehearsal',amount_total:900,currency:'gbp',metadata:{plixfen_checkout:R()}});
// an impersonation session, with its audit trail
const raw=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[digest(raw),'c'.repeat(64),T.org,T.seller,T.admin]);
const opU=R(),opOrg=R(),opSeller=R();await q('INSERT INTO users(id,email) VALUES($1,$2)',[opU,opU+'@rehearsal.test']);await q('INSERT INTO organisations VALUES($1,$2)',[opOrg,'Rehearsal operator']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[opOrg,opSeller]);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[opOrg,opSeller,opU]);await q('INSERT INTO platform_operators(user_id) VALUES($1)',[opU]);
const opRaw=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[digest(opRaw),'d'.repeat(64),opOrg,opSeller,opU]);
await startImpersonation({userId:opU,role:'admin',organisationId:opOrg,sellerId:opSeller,platformOperator:true,tokenHash:digest(opRaw)},{userId:T.admin,organisationId:T.org,sellerId:T.seller},'rehearsal');
const counts=await q("SELECT (SELECT count(*) FROM manual_grants) AS manual_grants,(SELECT count(*) FROM expenses) AS expenses,(SELECT count(*) FROM payment_disputes) AS disputes,(SELECT count(*) FROM payment_exceptions) AS exceptions,(SELECT count(*) FROM terms_acceptances) AS terms,(SELECT count(*) FROM customer_accounts) AS customers,(SELECT count(*) FROM web_sessions WHERE impersonator_user_id IS NOT NULL) AS impersonations");
console.log('seeded',JSON.stringify(counts.rows[0]));await pool.end();
