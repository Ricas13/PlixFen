import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {issueEmailVerification,verifyEmail,isEmailVerified,registerCustomer,joinStorefront,setRegistration,membershipsOf,switchMembership,checkFormToken,issueFormToken} from '../packages/db/identity.ts';
import {issueInvite,redeemInvite} from '../packages/db/invitations.ts';
import {hashPassword} from '../packages/domain/passwords.ts';
import {prepareTestCheckout} from '../packages/db/payments.ts';
await migrate();
const R=()=>randomUUID(),orgA=R(),orgB=R(),sa=R(),sb=R(),admA=R(),admB=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const email=(n:string)=>n+'-'+orgA.slice(0,8)+'@example.test',pw='a-very-long-password-1234';
try{
 for(const [o,s,a,n] of [[orgA,sa,admA,'A'],[orgB,sb,admB,'B']] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Store '+n]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[a,a+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[o,s,a]);}
 // Registration is off by default and only the storefront's own staff can enable it.
 assert.equal(await registerCustomer(sa,{name:'Al',email:email('al'),password:pw}),'unavailable');
 await assert.rejects(setRegistration({organisationId:orgA,sellerId:sa,userId:admB},true,10),/forbidden/);
 await setRegistration({organisationId:orgA,sellerId:sa,userId:admA},true,2);
 assert.equal(await registerCustomer(sa,{name:'Al',email:email('al'),password:'short'}),'invalid');assert.equal(await registerCustomer(sa,{name:'<b>',email:email('al'),password:pw}),'invalid');assert.equal(await registerCustomer(sa,{name:'Al',email:'not-an-email',password:pw}),'invalid');
 assert.equal(await registerCustomer(sa,{name:'Al',email:email('al'),password:pw}),'created');
 const m=await membershipsOf((await q('SELECT id FROM users WHERE email=$1',[email('al')])).rows[0].id);assert.deepEqual(m.map(x=>[x.seller_id,x.role]),[[sa,'customer']]);
 // Existing identity is not revealed or modified; storefront ownership of the account row is per seller.
 assert.equal(await registerCustomer(sa,{name:'Evil',email:email('al'),password:'another-long-password-9876'}),'unavailable');
 assert.equal((await q('SELECT count(*)::int AS n FROM customer_accounts WHERE organisation_id=$1',[orgA])).rows[0].n,1);
 // Daily cap.
 assert.equal(await registerCustomer(sa,{name:'Bo',email:email('bo'),password:pw}),'created');assert.equal(await registerCustomer(sa,{name:'Cy',email:email('cy'),password:pw}),'unavailable');
 // Universal identity: join a second storefront, switch sessions only between own memberships.
 const al=(await q('SELECT id FROM users WHERE email=$1',[email('al')])).rows[0].id;
 await assert.rejects(joinStorefront(al,sb),/registration_unavailable/);await setRegistration({organisationId:orgB,sellerId:sb,userId:admB},true,5);
 assert.equal((await joinStorefront(al,sb)).joined,true);assert.equal((await joinStorefront(al,sb)).joined,false);
 assert.equal((await membershipsOf(al)).length,2);
 const raw=R().replaceAll('-','')+R().replaceAll('-','');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[raw,R().replaceAll('-','')+R().replaceAll('-',''),orgA,sa,al]);
 await switchMembership(al,raw,orgB,sb);assert.equal((await q('SELECT organisation_id FROM web_sessions WHERE token_hash=$1',[raw])).rows[0].organisation_id,orgB);
 await assert.rejects(switchMembership(al,raw,orgB,R()),/forbidden/);await assert.rejects(switchMembership(admA,raw,orgA,sa),/forbidden/);
 assert.notEqual((await q('SELECT customer_id FROM customer_user_links WHERE user_id=$1 AND seller_id=$2',[al,sa])).rows[0].customer_id,(await q('SELECT customer_id FROM customer_user_links WHERE user_id=$1 AND seller_id=$2',[al,sb])).rows[0].customer_id,'separate customer records per storefront');
 // Invitation for an already-registered email attaches to the existing identity only with its password.
 const cid=R();await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[orgB,sb,cid,email('bo'),'Bo B']);
 const inv=await issueInvite({organisationId:orgB,sellerId:sb,userId:admB} as any,'customer',cid,email('bo'));
 {await assert.rejects(redeemInvite(inv,'wrong-password-wrong-password'),/invalid_invite/);await redeemInvite(inv,pw);assert.equal((await membershipsOf((await q('SELECT id FROM users WHERE email=$1',[email('bo')])).rows[0].id)).length,2);}
 // Email verification: registered users start unverified, cannot buy when required, and verify with a single-use token.
 assert.equal(await isEmailVerified(al),false);
 process.env.REQUIRE_EMAIL_VERIFICATION='true';await assert.rejects(prepareTestCheckout({organisationId:orgA,sellerId:sa,userId:al},R(),R(),'stripe'),/email_unverified/);delete process.env.REQUIRE_EMAIL_VERIFICATION;
 const ver=await issueEmailVerification(email('al'));assert.ok(ver&&/^[a-f0-9]{64}$/.test(ver.raw));assert.equal(await issueEmailVerification(email('al')),null,'resend is rate limited');assert.equal(await issueEmailVerification('nobody@example.test'),null);
 await assert.rejects(verifyEmail('b'.repeat(64),'Brand new password 12345'),/invalid_verification/);await assert.rejects(verifyEmail('short','Brand new password 12345'),/invalid_verification/);await verifyEmail(ver.raw,'Brand new password 12345');assert.equal(await isEmailVerified(al),true);await assert.rejects(verifyEmail(ver.raw,'Brand new password 12345'),/invalid_verification/,'single use');assert.equal(await issueEmailVerification(email('al')),null,'verified accounts need no email');
 
 {const fresh=email('fresh'),cid2=R();await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[orgB,sb,cid2,fresh,'Fresh']);const inv2=await issueInvite({organisationId:orgB,sellerId:sb,userId:admB} as any,'customer',cid2,fresh);await redeemInvite(inv2,pw);assert.equal(await isEmailVerified((await q('SELECT id FROM users WHERE email=$1',[fresh])).rows[0].id),false,'a link the seller hands over does not prove the person owns the mailbox');}
 // Form tokens: too fast, forged and expired submissions are rejected.
 const t=issueFormToken(Date.now());assert.equal(checkFormToken(t),false,'instant submit');assert.equal(checkFormToken(t,Date.now()+5000),true);assert.equal(checkFormToken(t,Date.now()+2*3600000),false);assert.equal(checkFormToken(t.replace(/.$/,c=>c==='0'?'1':'0'),Date.now()+5000),false);assert.equal(checkFormToken('garbage'),false);
 console.log('Registration, abuse limits, universal identity, joining and switching verified');
}finally{await pool.end();}
