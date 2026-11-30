import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash,createHmac} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {hashPassword} from '../packages/domain/passwords.ts';
import {prepareTestCheckout,openTestCheckout,settleStripeTestWebhook} from '../packages/db/payments.ts';
import {mkTenant} from './support/tenant.ts';
// Whole stories, per role, through the real sign-in and screens: a customer from first visit to deletion, an administrator handling a payment and a dispute, and a reseller
// onboarding their own customer. Payments are simulated with signed Stripe test events (there is no live Stripe here). Server on :3000.
await migrate();
const base='http://127.0.0.1:3000',R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const sha=(raw:string)=>createHash('sha256').update(raw).digest('hex');
type W={raw:string;csrf:string;th:string};
const sess=async(org:string,seller:string,user:string):Promise<W>=>{const raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[sha(raw),csrf,org,seller,user]);return {raw,csrf,th:sha(raw)};};
const call=(m:string,path:string,w:W|null,fields:Record<string,string>={},extra:Record<string,string>={})=>fetch(base+path,{method:m,redirect:'manual',headers:{...(w?{Cookie:'plixfen_session='+w.raw}:{}),...(m==='POST'?{'Content-Type':'application/x-www-form-urlencoded',Origin:base}:{}),...extra},body:m==='POST'?new URLSearchParams({...(w?{csrf:w.csrf}:{}),...fields}):undefined});
// real sign-in: the session comes from the server's own cookie
const login=async(email:string,password:string):Promise<W|null>=>{const r=await call('POST','/login',null,{email,password});if(r.status!==303)return null;const c=(((r.headers as any).getSetCookie?.()??[]) as string[]).find(x=>x.startsWith('plixfen_session='));if(!c)return null;const raw=c.split(';')[0]!.slice(16);const row=(await q('SELECT csrf_token FROM web_sessions WHERE token_hash=$1',[sha(raw)])).rows[0];return row?{raw,csrf:row.csrf_token,th:sha(raw)}:null;};
const A=await mkTenant(q),made:string[]=[];
const secret='whsec_test_'+R().replaceAll('-',''),account='acct_'+R().replaceAll('-','').slice(0,14),now0=Math.floor(Date.now()/1000);
const signed=(v:unknown)=>{const raw=Buffer.from(JSON.stringify(v));return {raw,signature:'t='+now0+',v1='+createHmac('sha256',secret).update(now0+'.').update(raw).digest('hex')};};
const pw='correct horse battery staple';
try{
 const admin=await sess(A.org,A.seller,A.admin);await q('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[admin.th]);
 await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[A.org,A.seller,R(),account]);
 // ================= ADMINISTRATOR: opens the storefront, with terms
 assert.equal((await call('POST','/storefront/registration',admin,{enabled:'yes',cap:'100'})).status,303);assert.equal((await call('POST','/storefront/terms',admin,{terms:'https://shop.test/terms',privacy:'https://shop.test/privacy'})).status,303);
 // ================= CUSTOMER: first visit to deletion
 let page=await (await call('GET','/shop/'+A.seller,null)).text();assert.ok(page.includes('Standard HD'),'the public shop lists the published plan');assert.ok(page.includes('/shop/'+A.seller+'/register'),'and offers to create an account');
 const reg=await (await call('GET','/shop/'+A.seller+'/register',null)).text();const ft=/name="ft" value="([^"]+)"/.exec(reg)![1]!;assert.ok(reg.includes('accept_terms')&&reg.includes('https://shop.test/terms'),'the form asks for agreement');
 const email='journey.'+R().slice(0,8)+'@j.test';made.push(email);
 await new Promise(r=>setTimeout(r,3200));
 const fields={name:'Jo Journey',email,password:pw,ft,website:''};
 let r=await call('POST','/shop/'+A.seller+'/register',null,fields);assert.equal(r.status,400,'registering without agreeing is refused');assert.equal((await q('SELECT count(*)::int AS n FROM users WHERE email=$1',[email])).rows[0].n,0,'nothing created');
 r=await call('POST','/shop/'+A.seller+'/register',null,{...fields,accept_terms:'yes'});assert.equal(r.status,200);assert.equal((await q('SELECT count(*)::int AS n FROM users WHERE email=$1',[email])).rows[0].n,1,'account created');
 assert.equal(await login(email,'wrong password here'),null,'wrong password');const cust=(await login(email,pw))!;assert.ok(cust,'signs in with the password they chose');
 page=await (await call('GET','/',cust)).text();assert.ok(page.includes('No active plan'),'a new customer is invited to choose a plan');assert.ok(!page.includes('Please review the'),'they agreed at sign-up, so no consent banner');
 // pays (simulated signed Stripe events)
 const uid=(await q('SELECT id FROM users WHERE email=$1',[email])).rows[0].id,u={organisationId:A.org,sellerId:A.seller,userId:uid};
 const quote=await prepareTestCheckout(u,A.version,A.server);const sessn=await openTestCheckout(u,quote.id,{key:'sk_test_fixture',publicOrigin:'https://plixfen.example.test'},async()=>Response.json({id:'cs_test_'+quote.id.replaceAll('-',''),url:'https://checkout.stripe.com/c/pay/test',livemode:false}));
 const pi='pi_'+quote.id.replaceAll('-','');const paid=signed({id:'evt_j_'+quote.id.replaceAll('-',''),type:'checkout.session.completed',account,livemode:false,data:{object:{id:sessn.id,mode:'payment',livemode:false,payment_status:'paid',payment_intent:pi,amount_total:600,currency:'gbp',metadata:{plixfen_checkout:quote.id}}}});
 const settled:any=await settleStripeTestWebhook(paid.raw,paid.signature,secret,now0);assert.equal(settled.status,'settled');
 r=await call('GET','/shop/payment-return',null);assert.ok((await r.text()).includes('Thank you'),'the return page is friendly');
 page=await (await call('GET','/',cust)).text();assert.ok(page.includes('Standard HD')&&!page.includes('No active plan'),'the customer now sees their plan');
 assert.equal((await call('GET','/inbox',cust)).status,200);const mine=await (await call('GET','/account/export.json',cust)).json();assert.ok(JSON.stringify(mine).includes('Standard HD'),'their own data export includes the plan');
 // ================= ADMINISTRATOR: sees the sale, then a chargeback, explains it, and it is won
 page=await (await call('GET','/payments',admin)).text();assert.ok(page.includes('Nothing to check'),'a clean payment creates nothing to repair');
 const cid=(await q('SELECT customer_id FROM customer_user_links WHERE user_id=$1',[uid])).rows[0].customer_id;
 page=await (await call('GET','/customers/why?customer='+cid,admin)).text();assert.ok(page.includes('Has access')&&page.includes('Active until'));
 const dispute=(type:string,id:string,status:string)=>{const e=signed({id,type,account,livemode:false,data:{object:{id:'dp_journey1',amount:600,currency:'gbp',payment_intent:pi,reason:'fraudulent',status,livemode:false,evidence_details:{due_by:now0+86400*7}}}});return settleStripeTestWebhook(e.raw,e.signature,secret,now0);};
 await dispute('charge.dispute.created','evt_jd1','needs_response');
 page=await (await call('GET','/payments',admin)).text();assert.ok(page.includes('Needs your response')&&page.includes('Chargebacks'),'the dispute shows on the payments page');
 page=await (await call('GET','/attention',admin)).text();assert.ok(page.includes('payment dispute')&&page.includes('Fix now'),'and is the most urgent item');
 page=await (await call('GET','/customers/why?customer='+cid,admin)).text();assert.ok(page.includes('bank is disputing')&&page.includes('No access'),'the why page explains the pause');assert.ok(page.includes('dispute in Stripe or PayPal'),'and what to do');
 await dispute('charge.dispute.closed','evt_jd2','won');page=await (await call('GET','/customers/why?customer='+cid,admin)).text();assert.ok(page.includes('Has access'),'winning restores access');
 // ================= CUSTOMER: deletes their account; the email is free again
 r=await call('POST','/account/delete',cust,{confirm_password:pw,confirm_text:'DELETE'});assert.equal(r.status,200);assert.ok((await r.text()).includes('Your account was deleted'));
 assert.equal(await login(email,pw),null,'cannot sign in any more');page=await (await call('GET','/customers',admin)).text();assert.ok(page.includes('Erased customer')&&!page.includes(email),'the administrator no longer sees their details');
 const ft2=/name="ft" value="([^"]+)"/.exec(await (await call('GET','/shop/'+A.seller+'/register',null)).text())![1]!;await new Promise(r=>setTimeout(r,3200));
 r=await call('POST','/shop/'+A.seller+'/register',null,{...fields,ft:ft2,accept_terms:'yes'});assert.equal((await q("SELECT count(*)::int AS n FROM users WHERE email=$1",[email])).rows[0].n,1,'they can come back with the same email');
 // ================= RESELLER: adds a customer, invites them, the customer activates and signs in
 const rSeller=R(),rUser=R(),rEmail='reseller.'+R().slice(0,8)+'@j.test';made.push(rEmail);
 await q("INSERT INTO sellers VALUES($1,$2,'reseller')",[A.org,rSeller]);await q("INSERT INTO reseller_profiles(organisation_id,seller_id,name) VALUES($1,$2,'Rita Reseller')",[A.org,rSeller]);await q("INSERT INTO reseller_agreements(organisation_id,seller_id,mode,status) VALUES($1,$2,'credits','active')",[A.org,rSeller]);
 await q('INSERT INTO users(id,email,password_hash,email_verified_at) VALUES($1,$2,$3,now())',[rUser,rEmail,await hashPassword(pw)]);await q("INSERT INTO memberships VALUES($1,$2,$3,'reseller')",[A.org,rSeller,rUser]);
 const rs=(await login(rEmail,pw))!;assert.ok(rs,'the reseller signs in');page=await (await call('GET','/',rs)).text();assert.ok(page.includes('Reseller overview'));
 const cEmail='rcust.'+R().slice(0,8)+'@j.test';made.push(cEmail);
 assert.equal((await call('POST','/customers',rs,{name:'Rita Customer',email:cEmail})).status,303);const rc=(await q('SELECT id FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND email=$3',[A.org,rSeller,cEmail])).rows[0].id;
 r=await call('POST','/invite',rs,{kind:'customer',target:rc});page=await r.text();const token=/\/activate\?token=([a-f0-9]{64})/.exec(page)?.[1];assert.ok(token,'an activation link is produced');
 page=await (await call('GET','/activate?token='+token,null)).text();assert.ok(page.includes('Choose a password'));assert.equal((await call('POST','/activate',null,{token:token!,password:'too short'})).status,400,'a weak password is refused');
 assert.equal((await call('POST','/activate',null,{token:token!,password:pw})).status,303,'the customer activates');assert.equal((await call('POST','/activate',null,{token:token!,password:pw})).status,400,'the link works once');
 const rcust=(await login(cEmail,pw))!;assert.ok(rcust,'and signs in');assert.equal((await call('GET','/',rcust)).status,200);assert.equal((await call('GET','/customers',rcust)).status,403,'customers have no staff pages');
 page=await (await call('GET','/customers',rs)).text();assert.ok(page.includes('Rita Customer')&&page.includes('Why access?'),'the reseller sees their customer');assert.ok(!page.includes('Fixture customer'),"and not the administrator's customers");
 assert.equal((await call('GET','/customers/why?customer='+rc,rs)).status,200);assert.equal((await call('GET','/customers/why?customer='+A.customer,rs)).status,404,"a reseller cannot look at the administrator's customer");
 for(const p of ['/operations','/servers','/resellers','/diagnostics.txt','/platform'])assert.equal((await call('GET',p,rs)).status,403,'reseller cannot open '+p);
 await q('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[rs.th]);r=await call('POST','/impersonate/start',rs,{user:(await q('SELECT user_id FROM customer_user_links WHERE customer_id=$1',[rc])).rows[0].user_id,org:A.org,seller:rSeller,reason:'Checking their view'});assert.equal(r.status,303,'the reseller can act as their own customer');
 console.log('Journeys verified: customer (visit, agree, register, sign in, pay, access, export, delete, return), administrator (sale, dispute, explanation, win), reseller (add, invite, activate, limits)');
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 await soft('DELETE FROM web_sessions WHERE organisation_id=$1',[A.org]);for(const t of ['terms_acceptances','registration_events','storefront_registration','seller_branding','payment_exceptions','payment_disputes','account_invitations','customer_user_links'])await soft('DELETE FROM '+t+' WHERE organisation_id=$1',[A.org]);
 for(const t of ['customer_accounts','reseller_agreements','reseller_profiles'])await soft('DELETE FROM '+t+' WHERE organisation_id=$1 AND seller_id<>$2',[A.org,A.seller]);await soft('DELETE FROM memberships WHERE organisation_id=$1 AND seller_id<>$2',[A.org,A.seller]);
 await A.cleanup();await soft('DELETE FROM sellers WHERE organisation_id=$1 AND id<>$2',[A.org,A.seller]);
 await soft("DELETE FROM audit_events WHERE actor_id IN (SELECT id FROM users WHERE email LIKE '%@j.test' OR email LIKE 'erased-%@deleted.invalid')");await soft("DELETE FROM terms_acceptances WHERE user_id IN (SELECT id FROM users WHERE email LIKE '%@j.test')");await soft("DELETE FROM users WHERE (email LIKE '%@j.test' OR email LIKE 'erased-%@deleted.invalid') AND id NOT IN (SELECT user_id FROM memberships)");
 await pool.end();
}
