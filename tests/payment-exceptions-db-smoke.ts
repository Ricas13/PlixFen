import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {prepareTestCheckout,openTestCheckout,settleStripeTestWebhook,cancelUnlaunchedCheckout} from '../packages/db/payments.ts';
import {resolveDesiredAccess} from '../packages/db/operations.ts';
import {sellerGrowth} from '../packages/db/analytics.ts';
import {mkTenant} from './support/tenant.ts';
// "Accept first, repair later": authentic payments are never rejected for business reasons. Server-side checks that protect against forgery stay strict.
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q);
const secret='whsec_test_'+R().replaceAll('-',''),account='acct_'+R().replaceAll('-','').slice(0,14),now0=Math.floor(Date.now()/1000);
const signed=(v:unknown)=>{const raw=Buffer.from(JSON.stringify(v));return {raw,signature:'t='+now0+',v1='+createHmac('sha256',secret).update(now0+'.').update(raw).digest('hex')};};
const u={organisationId:A.org,sellerId:A.seller,userId:A.cuser};
const send=(over:{event?:string;session:string;pi:string;amount:number;currency?:string;checkout:string;acct?:string})=>{const e=signed({id:over.event??'evt_'+R().replaceAll('-',''),type:'checkout.session.completed',account:over.acct??account,livemode:false,data:{object:{id:over.session,mode:'payment',livemode:false,payment_status:'paid',payment_intent:over.pi,amount_total:over.amount,currency:over.currency??'gbp',metadata:{plixfen_checkout:over.checkout}}}});return settleStripeTestWebhook(e.raw,e.signature,secret,now0);};
const open=async()=>{const quote=await prepareTestCheckout(u,A.version,A.server);const s=await openTestCheckout(u,quote.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+quote.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));return {quote,session:s.id as string,pi:'pi_'+quote.id.replaceAll('-','')};};
const exceptions=async(kind?:string)=>(await q('SELECT * FROM payment_exceptions WHERE organisation_id=$1'+(kind?" AND kind='"+kind+"'":'')+' ORDER BY created_at',[A.org])).rows;
try{
 const merchant=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[A.org,A.seller,merchant,account]);
 // ---- 1. normal payment: no exception
 let c1=await open();let r:any=await send({session:c1.session,pi:c1.pi,amount:600,checkout:c1.quote.id});assert.equal(r.status,'settled');assert.equal(r.flagged,0);assert.equal((await exceptions()).length,0,'a normal payment creates nothing to repair');
 const enabled=async(sub:string)=>(await resolveDesiredAccess(A.org,A.seller,sub)).policy.enabled;assert.equal(await enabled(r.subscriptionId),true);
 // ---- 2. customer paid a different amount: accepted, recorded as received, flagged
 await q("UPDATE subscription_access_holds SET released_at=now() WHERE organisation_id=$1",[A.org]);
 await q('DELETE FROM commercial_subscriptions WHERE FALSE');
 const other=await A.extraCustomer('other@fx.test','Other');const u2={...u};
 // a second customer's checkout (use the same login customer: extension of the same subscription would be an extension; start from a fresh plan by using a different server is overkill, so use the extension path)
 const c2=await (async()=>{const quote=await (await import('../packages/db/payments.ts')).prepareTestExtension(u,r.subscriptionId);const s=await openTestCheckout(u,quote.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+quote.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));return {quote,session:s.id as string,pi:'pi_'+quote.id.replaceAll('-','')};})();
 const endBefore=new Date((await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[r.subscriptionId])).rows[0].period_end).getTime();
 const r2:any=await send({session:c2.session,pi:c2.pi,amount:450,checkout:c2.quote.id});assert.equal(r2.status,'settled','a short payment is still accepted');assert.equal(r2.flagged,1);
 const ex2=(await exceptions('amount_differs'))[0];assert.deepEqual([Number(ex2.amount_minor),Number(ex2.expected_minor),ex2.currency,ex2.state],[450,600,'GBP','open']);
 assert.equal((await q('SELECT amount_minor FROM payment_transactions WHERE external_payment_id=$1',[c2.pi])).rows[0].amount_minor,'450','what was really received is what is recorded');
 assert.ok(new Date((await q('SELECT period_end FROM commercial_subscriptions WHERE id=$1',[r.subscriptionId])).rows[0].period_end).getTime()>endBefore+25*86400000,'the customer still got their days');
 // ---- 3. same signed event replayed: once; same checkout paid twice: kept out of the plan, flagged
 const e3=signed({id:'evt_dup_x',type:'checkout.session.completed',account,livemode:false,data:{object:{id:c2.session,mode:'payment',livemode:false,payment_status:'paid',payment_intent:c2.pi,amount_total:450,currency:'gbp',metadata:{plixfen_checkout:c2.quote.id}}}});
 assert.equal((await settleStripeTestWebhook(e3.raw,e3.signature,secret,now0)).status,'duplicate','same payment again: duplicate');
 const dbl:any=await send({session:c2.session,pi:'pi_second_'+R().replaceAll('-',''),amount:600,checkout:c2.quote.id});assert.equal(dbl.status,'needs_repair');assert.equal(dbl.reason,'extra_payment');assert.equal((await exceptions('extra_payment')).length,1);
 assert.equal((await q('SELECT count(*)::int AS n FROM payment_transactions WHERE checkout_id=$1',[c2.quote.id])).rows[0].n,1,'one payment row per checkout');
 // ---- 4. paid after the checkout expired / was cancelled: access given, flagged
 const c4=await open();await q("UPDATE checkout_intents SET state='expired' WHERE id=$1",[c4.quote.id]);
 const r4:any=await send({session:c4.session,pi:c4.pi,amount:600,checkout:c4.quote.id});assert.equal(r4.status,'settled','late payment is accepted');assert.equal(await enabled(r4.subscriptionId),true,'and the customer gets access');
 const late=(await exceptions('paid_after_expiry'));assert.equal(late.length,1);assert.equal(late[0].subscription_id,r4.subscriptionId);assert.equal((await q('SELECT state FROM checkout_intents WHERE id=$1',[c4.quote.id])).rows[0].state,'settled');
 // ---- 4b. credit that was given back when a checkout expired and spent again, then the late payment arrives: accepted, and the overspend is flagged
 {const cx=await open();
  await q('INSERT INTO customer_value_credits(organisation_id,seller_id,id,customer_id,currency,amount_minor,reason,source_subscription_id) VALUES($1,$2,$3,$4,$5,300,$6,$7)',[A.org,A.seller,R(),A.customer,'GBP','test credit',r4.subscriptionId]);
  await q('INSERT INTO customer_credit_applications(organisation_id,seller_id,checkout_id,customer_id,currency,amount_minor) VALUES($1,$2,$3,$4,$5,300)',[A.org,A.seller,cx.quote.id,A.customer,'GBP']);
  await q("UPDATE checkout_intents SET state='expired' WHERE id=$1",[cx.quote.id]); // the credit is free again
  const cy=await open(); // ...and the next checkout spends it again (the checkout applies the free credit by itself)
  assert.equal((await q('SELECT amount_minor::int AS a FROM customer_credit_applications WHERE checkout_id=$1',[cy.quote.id])).rows[0]?.a,300);
  const rY:any=await send({session:cy.session,pi:cy.pi,amount:600,checkout:cy.quote.id});assert.equal(rY.status,'settled');
  const rX:any=await send({session:cx.session,pi:cx.pi,amount:600,checkout:cx.quote.id});assert.equal(rX.status,'settled','the late payment is still accepted');
  const twice=(await exceptions('needs_review')).filter(e=>/credit was used twice/.test(e.detail));assert.equal(twice.length,1,'the overspent credit is flagged for repair');
 }
 // ---- 4c. a checkout past its expiry time that the worker has not closed yet (still 'pending') has also released its credit; the late payment must be checked too
 {const credit=await import('../packages/db/customer-credit.ts');
  await q('INSERT INTO customer_value_credits(organisation_id,seller_id,id,customer_id,currency,amount_minor,reason,source_subscription_id) VALUES($1,$2,$3,$4,$5,1000,$6,$7)',[A.org,A.seller,R(),A.customer,'GBP','credit for 4c',r4.subscriptionId]);
  const bal0=await (async()=>{const c=await pool.connect();try{return await credit.creditBalance(c,A.org,A.seller,A.customer,'GBP');}finally{c.release();}})();
  const cx=await open();const appX=Number((await q('SELECT amount_minor FROM customer_credit_applications WHERE checkout_id=$1',[cx.quote.id])).rows[0]?.amount_minor??0);assert.ok(appX>0,'credit was applied to the first checkout');
  await q("UPDATE checkout_intents SET state='expired' WHERE id=$1",[cx.quote.id]); // credit becomes free again
  const cy=await open();assert.ok(Number((await q('SELECT amount_minor FROM customer_credit_applications WHERE checkout_id=$1',[cy.quote.id])).rows[0]?.amount_minor??0)>0,'and is spent on the next checkout');
  const rY:any=await send({session:cy.session,pi:cy.pi,amount:600-appX,checkout:cy.quote.id});assert.equal(rY.status,'settled');
  // the first checkout looks like it was merely slow to be closed: past its expiry time, still pending
  await q("UPDATE checkout_intents SET state='pending',expires_at=now()-interval '5 minutes' WHERE id=$1",[cx.quote.id]);
  const before=(await exceptions('needs_review')).filter(e=>e.code==='credit_overdrawn').length;
  const rX:any=await send({session:cx.session,pi:cx.pi,amount:600-appX,checkout:cx.quote.id});assert.equal(rX.status,'settled','accepted');
  assert.equal((await exceptions('needs_review')).filter(e=>e.code==='credit_overdrawn').length,before+1,'the overspend is flagged even though the checkout still said pending');
  // ---- 4d. credit operations for one customer are serialised: while one transaction holds the customer's credit lock, settling a checkout that used credit waits for it
  const cz=await open();assert.ok(Number((await q('SELECT amount_minor FROM customer_credit_applications WHERE checkout_id=$1',[cz.quote.id])).rows[0]?.amount_minor??0)>=0);
  await q('INSERT INTO customer_credit_applications(organisation_id,seller_id,checkout_id,customer_id,currency,amount_minor) VALUES($1,$2,$3,$4,$5,10) ON CONFLICT DO NOTHING',[A.org,A.seller,cz.quote.id,A.customer,'GBP']);
  const holder=await pool.connect();await holder.query('BEGIN');await credit.lockCreditAccount(holder,A.org,A.seller,A.customer,'GBP');
  let done=false;const settling=send({session:cz.session,pi:cz.pi,amount:600-Number((await q('SELECT amount_minor FROM customer_credit_applications WHERE checkout_id=$1',[cz.quote.id])).rows[0].amount_minor),checkout:cz.quote.id}).then(r=>{done=true;return r;});
  await new Promise(r=>setTimeout(r,600));assert.equal(done,false,'settlement waits while another credit operation holds the lock');
  await holder.query('COMMIT');holder.release();const rZ:any=await settling;assert.equal(rZ.status,'settled','and goes ahead once it is released');
 }
 // ---- 5. payment for a checkout we do not know: recorded, never lost, no access (we do not know whose)
 const un:any=await send({session:'cs_test_unknown',pi:'pi_unknown_'+R().replaceAll('-',''),amount:600,checkout:R()});assert.equal(un.status,'needs_repair');assert.equal(un.reason,'unmatched');
 const unmatched=(await exceptions('unmatched'))[0];assert.deepEqual([Number(unmatched.amount_minor),unmatched.state,unmatched.customer_id],[600,'open',null]);
 const again:any=await send({event:'evt_same_unknown',session:'cs_test_unknown',pi:unmatched.external_payment_id,amount:600,checkout:R()});assert.equal(again.status,'needs_repair');assert.equal((await exceptions('unmatched')).length,1,'the same payment is only listed once');
 // wrong session id for a real checkout is also "unmatched", not a rejection
 const c5=await open();const mis:any=await send({session:'cs_test_wrongsession',pi:c5.pi,amount:600,checkout:c5.quote.id});assert.equal(mis.status,'needs_repair');assert.equal((await q('SELECT state FROM checkout_intents WHERE id=$1',[c5.quote.id])).rows[0].state,'pending','the real checkout is left alone');
 // ---- 6. what must stay strict: bad signature and an unknown merchant
 const forged=signed({id:'evt_forged',type:'checkout.session.completed',account,livemode:false,data:{object:{id:c5.session,mode:'payment',livemode:false,payment_status:'paid',payment_intent:c5.pi,amount_total:600,currency:'gbp',metadata:{plixfen_checkout:c5.quote.id}}}});
 await assert.rejects(settleStripeTestWebhook(forged.raw,forged.signature.replace(/v1=(.)/,(_m,ch)=>'v1='+(ch==='0'?'1':'0')),secret,now0),/invalid_stripe_signature/,'forged signatures are still refused');
 await assert.rejects(send({session:c5.session,pi:c5.pi,amount:600,checkout:c5.quote.id,acct:'acct_notours123456'}),/merchant_not_configured/,'unknown merchant is still refused');
 assert.equal((await q('SELECT count(*)::int AS n FROM payment_transactions WHERE external_payment_id=$1',[c5.pi])).rows[0].n,0,'nothing recorded for a forged event');
 // ---- money: received amounts count in profit (including the flagged 4.50)
 const gr=await sellerGrowth(A.org,A.seller,'30d');assert.equal(gr.totals.revenue,Number((await q('SELECT coalesce(sum(amount_minor),0)::text AS s FROM payment_transactions WHERE organisation_id=$1',[A.org])).rows[0].s),'all money received counts (every recorded payment, whatever flagged it)');
 await cancelUnlaunchedCheckout(u,c5.quote.id).catch(()=>{});
 console.log('Accept first, repair later: different amount, double payment, late payment, unmatched payment, replay and the checks that stay strict verified');
}finally{await A.cleanup();await pool.end();}
