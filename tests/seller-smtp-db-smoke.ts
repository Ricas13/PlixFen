import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
process.env.AUTH_ENCRYPTION_KEY=randomBytes(32).toString('hex');
const {saveSellerSmtp,getSellerSmtp,testSellerSmtp,setSellerSmtpEnabled,removeSellerSmtp,sendForSeller,sendForSellerId,sellerHasOwnEmail}=await import('../packages/db/seller-email.ts');
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),adminA=R(),adminB=R(),cust=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const act=(o:string,s:string,u:string)=>({organisationId:o,sellerId:s,userId:u});
const input={host:'smtp.sellera.example',port:587,username:'seller-a',password:'S3cret-Pass-word!',fromAddress:'hello@sellera.example',fromName:'Seller A',replyTo:'support@sellera.example'};
const pub=async()=>[{address:'93.184.216.34',family:4}];
let sent:any[]=[],fail:Error|null=null,opened:any[]=[];
const mailer=(o:any)=>{opened.push(o);return {async sendMail(m:any){if(fail)throw fail;sent.push(m);},close(){}};};
const platform:any[]=[];const platformSend=async(to:string,subject:string,text:string)=>{platform.push({to,subject,text});};
try{
 for(const [o,s,u] of [[A,sa,adminA],[B,sb,adminB]] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Sm '+o.slice(0,4)]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@staff.example']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[o,s,u]);}
 await q('INSERT INTO users(id,email) VALUES($1,$2)',[cust,cust+'@c.example']);await q("INSERT INTO memberships VALUES($1,$2,$3,'customer')",[A,sa,cust]);
 await assert.rejects(saveSellerSmtp(act(A,sa,cust),input),/forbidden/);await assert.rejects(getSellerSmtp(act(A,sa,cust)),/forbidden/);
 await assert.rejects(saveSellerSmtp(act(A,sa,adminA),{...input,port:25}),/invalid_smtp_port/);await assert.rejects(saveSellerSmtp(act(A,sa,adminA),{...input,password:''}),/invalid_smtp_credentials/,'a first save needs a password');
 await saveSellerSmtp(act(A,sa,adminA),input);
 // The password is encrypted at rest and never returned.
 const raw=(await q('SELECT * FROM seller_smtp WHERE organisation_id=$1',[A])).rows[0];assert.ok(!JSON.stringify(raw).includes(input.password));assert.match(raw.credential_box,/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
 const view=await getSellerSmtp(act(A,sa,adminA));assert.equal(view.host,'smtp.sellera.example');assert.ok(!('credential_box' in view)&&!JSON.stringify(view).includes('S3cret'));assert.equal(view.enabled,false);
 await assert.rejects(setSellerSmtpEnabled(act(A,sa,adminA),true),/verify_first/,'cannot be switched on before a passing test');
 // Not used for customers until verified and enabled.
 await sendForSeller(A,sa,'c@example.com','S','T',platformSend,{lookup:pub,mailer});assert.equal(platform.length,1);assert.equal(sent.length,0);assert.equal(await sellerHasOwnEmail(A,sa),false);
 // A failing test records only a short code and keeps it off.
 fail=Object.assign(new Error('535 5.7.8 Authentication failed for user seller-a password S3cret-Pass-word!'),{code:'EAUTH',responseCode:535});
 let t=await testSellerSmtp(act(A,sa,adminA),{lookup:pub,mailer});assert.deepEqual(t,{ok:false,code:'authentication_failed'});assert.equal((await getSellerSmtp(act(A,sa,adminA))).last_error,'authentication_failed');assert.ok(!JSON.stringify((await q('SELECT * FROM seller_smtp').then(r=>r.rows))).includes('Authentication failed for user'));
 // A private/unresolvable server is refused before any connection is made.
 opened=[];t=await testSellerSmtp(act(A,sa,adminA),{lookup:async()=>[{address:'169.254.169.254',family:4}],mailer});assert.deepEqual(t,{ok:false,code:'host_not_public'});assert.equal(opened.length,0,'nothing was connected to');
 // A passing test goes to the tester's own address, from the seller's sender, and unlocks enabling.
 fail=null;sent=[];opened=[];t=await testSellerSmtp(act(A,sa,adminA),{lookup:pub,mailer});assert.deepEqual(t,{ok:true});assert.equal(sent.length,1);assert.equal(sent[0].to,adminA+'@staff.example');assert.match(sent[0].from,/Seller A.*hello@sellera.example/);assert.equal(sent[0].replyTo,'support@sellera.example');
 assert.equal(opened[0].host,'93.184.216.34','connected to the vetted address');assert.equal(opened[0].tls.servername,'smtp.sellera.example');assert.equal(opened[0].auth.pass,input.password,'decrypted only to connect');
 await setSellerSmtpEnabled(act(A,sa,adminA),true);assert.equal(await sellerHasOwnEmail(A,sa),true);
 // Customer mail now goes through the seller's server; sender and subject are sanitised.
 sent=[];platform.length=0;await sendForSeller(A,sa,'c@example.com','Hi\r\nBcc: x@y.com','Body',platformSend,{lookup:pub,mailer});assert.equal(platform.length,0);assert.equal(sent.length,1);assert.ok(!/[\r\n]/.test(sent[0].subject));
 await sendForSellerId(sa,'c2@example.com','S','T',platformSend,{lookup:pub,mailer});assert.equal(sent.length,2);
 await assert.rejects(sendForSeller(A,sa,'not an address','S','T',platformSend,{lookup:pub,mailer}),/invalid_recipient/);
 // Another seller is unaffected and uses the platform sender.
 platform.length=0;await sendForSeller(B,sb,'c@example.com','S','T',platformSend,{lookup:pub,mailer});assert.equal(platform.length,1);
 // If the seller's server fails later, the error is surfaced (not silently replaced by the platform sender) and recorded.
 fail=Object.assign(new Error('boom'),{code:'ETIMEDOUT'});platform.length=0;await assert.rejects(sendForSeller(A,sa,'c@example.com','S','T',platformSend,{lookup:pub,mailer}));assert.equal(platform.length,0);assert.equal((await getSellerSmtp(act(A,sa,adminA))).last_error,'cannot_connect');fail=null;
 // Saving again un-verifies; a blank password keeps the stored one; tests are rate limited.
 await saveSellerSmtp(act(A,sa,adminA),{...input,password:'',fromName:'Seller A Ltd'});let v2=await getSellerSmtp(act(A,sa,adminA));assert.equal(v2.verified_at,null);assert.equal(v2.enabled,false);assert.equal(v2.from_name,'Seller A Ltd');
 sent=[];assert.deepEqual(await testSellerSmtp(act(A,sa,adminA),{lookup:pub,mailer}),{ok:true});assert.equal(sent.length,1);assert.equal(opened.at(-1).auth.pass,input.password,'the stored password was kept');
 await assert.rejects(testSellerSmtp(act(B,sb,adminB),{lookup:pub,mailer}),/not_configured/,'another workspace has nothing to test');
 await testSellerSmtp(act(A,sa,adminA),{lookup:pub,mailer});await assert.rejects(testSellerSmtp(act(A,sa,adminA),{lookup:pub,mailer}),/rate_limited/);
 // Audit trail has no secrets.
 const audit=(await q("SELECT action,metadata FROM audit_events WHERE organisation_id=$1 AND action LIKE 'email.%'",[A])).rows;for(const a of ['email.settings_saved','email.test_failed','email.test_ok','email.enabled'])assert.ok(audit.some(x=>x.action===a),a);assert.ok(!JSON.stringify(audit).includes('S3cret'));
 await removeSellerSmtp(act(A,sa,adminA));assert.equal(await getSellerSmtp(act(A,sa,adminA)),null);
 console.log('Seller SMTP: encrypted storage, SSRF-safe connection, test-before-use, routing, no silent fallback, rate limit and isolation verified');
}finally{await q("DELETE FROM rate_limits WHERE key LIKE 'smtp-test:%'");await pool.end();}
