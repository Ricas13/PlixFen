import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {prepareTestCheckout,openTestCheckout,settleStripeTestWebhook} from '../packages/db/payments.ts';
import {recordPayPalDispute,listDisputes,setDisputeSettings,disputeSettings} from '../packages/db/disputes.ts';
import {resolveDesiredAccess} from '../packages/db/operations.ts';
import {sellerGrowth} from '../packages/db/analytics.ts';
import {attentionItems} from '../packages/db/attention.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);
const secret='whsec_test_'+R().replaceAll('-',''),account='acct_'+R().replaceAll('-','').slice(0,14),now0=Math.floor(Date.now()/1000);
const signed=(v:unknown)=>{const raw=Buffer.from(JSON.stringify(v));return {raw,signature:'t='+now0+',v1='+createHmac('sha256',secret).update(now0+'.').update(raw).digest('hex')};};
const u={organisationId:A.org,sellerId:A.seller,userId:A.cuser};
const send=(type:string,id:string,pi:string,status:string,over:Record<string,unknown>={})=>{const e=signed({id,type,account,livemode:false,data:{object:{id:'dp_'+pi.slice(3,19),amount:600,currency:'gbp',payment_intent:pi,reason:'fraudulent',status,livemode:false,evidence_details:{due_by:now0+86400*6},...over}}});return settleStripeTestWebhook(e.raw,e.signature,secret,now0);};
try{
 await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[A.org,A.seller,R(),account]);
 const pay=async()=>{const quote=await prepareTestCheckout(u,A.version,A.server);const s=await openTestCheckout(u,quote.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+quote.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));
  const pi='pi_'+quote.id.replaceAll('-','');const e=signed({id:'evt_'+quote.id.replaceAll('-',''),type:'checkout.session.completed',account,livemode:false,data:{object:{id:s.id,mode:'payment',livemode:false,payment_status:'paid',payment_intent:pi,amount_total:quote.amountMinor,currency:'gbp',metadata:{plixfen_checkout:quote.id}}}});
  const r=await settleStripeTestWebhook(e.raw,e.signature,secret,now0);assert.equal(r.status,'settled');return {pi,sub:(r as any).subscriptionId as string};};
 const {pi,sub}=await pay();const enabled=async()=>(await resolveDesiredAccess(A.org,A.seller,sub)).policy.enabled;
 assert.equal(await enabled(),true,'a paying customer has access');
 // ---- opened: recorded, access paused, attention raised
 assert.equal((await send('charge.dispute.created','evt_d1',pi,'needs_response')).status,'dispute_recorded');
 let d=(await listDisputes(A.actor))[0]!;assert.deepEqual([d.state,d.amountMinor,d.currency,d.reason,d.provider],['open',600,'GBP','fraudulent','stripe']);assert.ok(d.dueAt&&d.dueAt.getTime()>Date.now());
 assert.equal(await enabled(),false,'access is paused while the dispute is open');
 assert.equal((await send('charge.dispute.created','evt_d1',pi,'needs_response')).status,'dispute_duplicate','same event twice: once');
 let items=await attentionItems({...A.actor,role:'admin'});assert.equal(items.find(i=>i.key==='disputes')?.count,1);assert.equal(items[0]!.key,'disputes','disputes are the most urgent thing');
 // ---- under review, then won: access comes back; a late "open" event cannot reopen it
 await send('charge.dispute.updated','evt_d2',pi,'under_review');assert.equal((await listDisputes(A.actor))[0]!.state,'under_review');assert.equal(await enabled(),false);
 await send('charge.dispute.closed','evt_d3',pi,'won');d=(await listDisputes(A.actor))[0]!;assert.equal(d.state,'won');assert.ok(d.closedAt);assert.equal(await enabled(),true,'won: access restored');
 await send('charge.dispute.updated','evt_d4',pi,'needs_response');assert.equal((await listDisputes(A.actor))[0]!.state,'won','late open event ignored');assert.equal(await enabled(),true);
 let gr=await sellerGrowth(A.org,A.seller,'30d');assert.equal(gr.totals.profit,600,'a won dispute costs nothing');
 // ---- second payment: lost dispute ends access and counts against profit
 const second=await pay();const enabled2=async()=>(await resolveDesiredAccess(A.org,A.seller,second.sub)).policy.enabled;
 await send('charge.dispute.created','evt_l1',second.pi,'needs_response');assert.equal(await enabled2(),false);
 await send('charge.dispute.closed','evt_l2',second.pi,'lost');assert.equal((await q('SELECT state FROM commercial_subscriptions WHERE id=$1',[second.sub])).rows[0].state,'expired','lost: access ended');assert.equal(await enabled2(),false);
 gr=await sellerGrowth(A.org,A.seller,'30d');assert.equal(gr.totals.revenue,1200);assert.equal(gr.totals.profit,600,'revenue 12.00 minus the 6.00 lost dispute');
 // ---- seller can choose not to pause access while a dispute is open
 assert.equal((await disputeSettings(A.actor)).suspendOnOpen,true);await setDisputeSettings(A.actor,false);assert.equal((await disputeSettings(A.actor)).suspendOnOpen,false);
 const third=await pay();await send('charge.dispute.created','evt_n1',third.pi,'needs_response');assert.equal((await resolveDesiredAccess(A.org,A.seller,third.sub)).policy.enabled,true,'setting off: access continues while open');
 await assert.rejects(setDisputeSettings({...A.actor,userId:A.cuser},true),/forbidden/);
 // ---- safety: wrong amount, unknown payment, other tenant's merchant, live events
 await assert.rejects(send('charge.dispute.created','evt_x1',pi,'needs_response',{amount:99999}),/settlement_mismatch/);
 assert.equal((await send('charge.dispute.created','evt_x2','pi_doesnotexist','needs_response') as any).status,'ignored','a dispute about a sale made outside PlixFen is acknowledged, not retried for ever');
 assert.equal((await settleStripeTestWebhook(...Object.values(signed({id:'evt_x3',type:'charge.dispute.created',account:'acct_unknown1234',livemode:false,data:{object:{id:'dp_x',amount:600,currency:'gbp',payment_intent:pi,status:'needs_response',livemode:false}}})) as [Buffer,string],secret,now0) as any).status,'ignored','an account that is no longer connected');
 assert.equal((await listDisputes(B.actor)).length,0,'another tenant sees none');
 // ---- PayPal: same engine
 const ppAccount='PPM'+R().replaceAll('-','').slice(0,10);await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'paypal',$4,true,'verified')",[B.org,B.seller,R(),ppAccount]);
 assert.equal((await recordPayPalDispute(ppAccount,{id:'WH-1',event_type:'CUSTOMER.DISPUTE.CREATED',resource:{dispute_id:'PP-D-1',status:'OPEN',dispute_amount:{currency_code:'GBP',value:'6.00'},disputed_transactions:[{seller_transaction_id:'CAPTURE123456'}]}}) as any).status,'ignored');
 console.log('Chargebacks: open, review, won, lost, duplicates, settings, safety and isolation verified');
}finally{await A.cleanup();await B.cleanup();await pool.end();}
