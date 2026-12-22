import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {testKey,testCert} from './support/test-tls.ts';
import {createServer} from 'node:https';import type {AddressInfo} from 'node:net';
process.env.AUTH_ENCRYPTION_KEY??=randomBytes(32).toString('hex');
const {pool,migrate}=await import('../packages/db/connection.ts');const {issueInvite,redeemInvite}=await import('../packages/db/invitations.ts');
const {confirmIdentity}=await import('../packages/db/step-up.ts');const {requiresPrivilegedMfa}=await import('../packages/db/mfa.ts');
const dev=await import('../packages/db/developer.ts');const mail=await import('../packages/db/seller-email.ts');const bc=await import('../packages/db/broadcasts.ts');
const {hashPassword}=await import('../packages/domain/passwords.ts');const {mkTenant}=await import('./support/tenant.ts');const {sections}=await import('./support/sections.ts');
// Ways one tenant (or one stolen session) could reach further than it should.
await migrate();const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a),S=sections(),A=await mkTenant(q),B=await mkTenant(q),right='The-real-password-of-this-person';
const tick=(ms:number)=>new Promise(r=>setTimeout(r,ms));
try{
 await S.run('1 an invitation cannot be used to guess the password of someone who already has an account',async()=>{
  const email='target-'+R().slice(0,8)+'@s.test';await q('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',[R(),email,await hashPassword(right)]);const cust=await A.extraCustomer(email);
  const invite=()=>issueInvite(A.actor,'customer',cust,email);let raw=await invite();
  const tries=await Promise.allSettled(Array.from({length:12},(_,i)=>redeemInvite(raw,'wrong-password-attempt-'+i)));const checked=tries.filter(t=>t.status==='rejected'&&/invalid_invite/.test(String(t.reason))).length;
  assert.ok(checked<=5,'at most 5 guesses are checked, even all at once ('+checked+')');raw=await invite();await assert.rejects(redeemInvite(raw,right),/too_many_attempts/,'and a fresh invitation does not reset the count');
  await q("DELETE FROM rate_limits WHERE key LIKE 'invite:%'");await redeemInvite(raw,right);
 });
 await S.run('2 a burst of guesses at the "confirm it is you" step is stopped after five',async()=>{
  const id=R(),th=randomBytes(32).toString('hex');await q('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',[id,id+'@s.test',await hashPassword(right)]);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[A.org,A.seller,id]);await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[th,'c'.repeat(64),A.org,A.seller,id]);
  for(let i=0;i<8;i++)assert.equal(await confirmIdentity(id,th,right,''),'ok','a correct password never uses up the allowance');
  const r=await Promise.all(Array.from({length:20},(_,i)=>confirmIdentity(id,th,'wrong-password-attempt-'+i,'')));assert.ok(r.filter(x=>x==='wrong').length<=5,JSON.stringify(r));assert.equal(await confirmIdentity(id,th,right,''),'locked');
 });
 await S.run('3 support staff, who can read every customer, need an authenticator when staff do',async()=>{
  const id=R();await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@s.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'support')",[A.org,A.seller,id]);process.env.REQUIRE_PRIVILEGED_MFA='true';try{assert.equal(await requiresPrivilegedMfa(id),true);assert.equal(await requiresPrivilegedMfa(A.cuser),false);}finally{delete process.env.REQUIRE_PRIVILEGED_MFA;}
 });
 await S.run('4 an API token stops working when the person who made it leaves',async()=>{
  const id=R();await q('INSERT INTO users(id,email) VALUES($1,$2)',[id,id+'@s.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[A.org,A.seller,id]);const raw=await dev.createToken({...A.actor,userId:id},'leaver');assert.ok(await dev.authenticateToken(raw));
  await q('DELETE FROM memberships WHERE user_id=$1',[id]);assert.equal(await dev.authenticateToken(raw),null);const kept=await dev.createToken(A.actor,'stays');assert.ok(await dev.authenticateToken(kept));
 });
 await S.run('5 a webhook receiver that trickles its answer cannot hold up the worker',async()=>{
  const cert=testCert;let mode='body';const srv=createServer({key:testKey,cert},(_q,res)=>{if(mode==='body'){res.writeHead(200);const t=setInterval(()=>res.write('.'),100);res.on('close',()=>clearInterval(t));}else if(mode==='headers'){const t=setInterval(()=>res.socket?.write('H'),100);res.on('close',()=>clearInterval(t));}else res.writeHead(204).end();});
  await new Promise<void>(r=>srv.listen(0,'127.0.0.1',r));const port=(srv.address() as AddressInfo).port,go=()=>Promise.race([(dev.safePost as any)('https://slow.example.com:'+port+'/',"{}",{},{lookup:async()=>[{address:'127.0.0.1',family:4}],allowPrivate:true,ca:cert,deadlineMs:1500}).catch((e:Error)=>'failed: '+e.message),tick(4000).then(()=>'STILL WAITING')]);
  try{assert.equal(await go(),200,'the status is all we need; the endless body is dropped');mode='headers';assert.match(String(await go()),/failed/);mode='fast';assert.equal(await go(),204);}finally{srv.closeAllConnections();srv.close();}
 });
 await S.run('6 a mail server that never answers is given up on, and one seller\'s bad server does not delay another\'s mail',async()=>{
  const pub=async()=>[{address:'93.184.216.34',family:4}],good=(sent:any[])=>()=>({async sendMail(m:any){sent.push(m);},close(){}});
  for(const t of [A,B]){await mail.saveSellerSmtp(t.actor,{host:t===A?'smtp.hang.example':'smtp.good.example',port:587,username:'u',password:'S3cret-Pass-word!',fromAddress:'hello@shop.example',fromName:'Shop'});assert.equal((await mail.testSellerSmtp(t.actor,{lookup:pub,mailer:good([])})).ok,true);await mail.setSellerSmtpEnabled(t.actor,true);await bc.startBroadcast(t.actor,{subject:'Hi',body:'Hello {{name}}',segment:'all'});}
  const sent:any[]=[];const mailer=((o:any)=>String(JSON.stringify(o)).includes('hang')?{sendMail:()=>new Promise(()=>{}),close(){}}:good(sent)()) as any;
  const t0=Date.now();const done=await Promise.race([(bc.processBroadcasts as any)({mailer,lookup:pub,deadlineMs:300,sellerBudgetMs:1000}).then(()=>true),tick(6000).then(()=>false)]);assert.equal(done,true,'the pass finishes');assert.ok(Date.now()-t0<5000);assert.ok(sent.length>=1,'the other seller\'s mail went out');
  // ---- and mail to many people carries the header that lets mail apps show an unsubscribe button
  assert.match(sent[0].headers?.['List-Unsubscribe']??'',/^<https?:\/\/[^>]+\/unsubscribe\?t=[^>]+>$/);assert.equal(sent[0].headers['List-Unsubscribe-Post'],'List-Unsubscribe=One-Click');
 });
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 for(const t of [A,B]){for(const tb of ['broadcast_recipients','broadcasts','seller_smtp','api_tokens','account_invitations','web_sessions'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[t.org]);await t.cleanup();}
 await soft("DELETE FROM rate_limits WHERE key LIKE 'invite:%' OR key LIKE 'stepup:%'");await soft("DELETE FROM users WHERE email LIKE '%@s.test'");await pool.end();S.finish();
}
