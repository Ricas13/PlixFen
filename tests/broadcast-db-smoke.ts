import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
process.env.AUTH_ENCRYPTION_KEY=randomBytes(32).toString('hex');process.env.PUBLIC_ORIGIN='https://shop.example.test';
const {saveSellerSmtp,testSellerSmtp,setSellerSmtpEnabled}=await import('../packages/db/seller-email.ts');
const {audienceSize,saveTemplate,listTemplates,deleteTemplate,startBroadcast,cancelBroadcast,listBroadcasts,processBroadcasts,unsubscribe}=await import('../packages/db/broadcasts.ts');
const {unsubscribeToken}=await import('../packages/domain/broadcast.ts');
const {mkTenant}=await import('./support/tenant.ts');
await migrate();const q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);
const pub=async()=>[{address:'93.184.216.34',family:4}];let sent:any[]=[],fail=false;
const mailer=(_o:any)=>({async sendMail(m:any){if(fail)throw Error('boom');sent.push(m);},close(){}});
const sub=async(t:typeof A,cid:string,state:string,end:string)=>{await q("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,'silo',$6,$7,now()-interval '60 days',now()+$8::interval,600,'GBP')",[t.org,t.seller,randomUUID(),cid,t.version,t.server,state,end]);};
try{
 // people: the fixture customer is "never", plus an active one, a lapsed one, one who opts out, one erased, one with e-mail switched off
 const active=await A.extraCustomer('active@c.test','Ann Active'),lapsed=await A.extraCustomer('lapsed@c.test','Lou Lapsed'),optout=await A.extraCustomer('stop@c.test','Stan Stop'),erased=await A.extraCustomer('erased-1@deleted.invalid','Gone'),quiet=await A.extraCustomer('quiet@c.test','Quinn Quiet');
 await sub(A,active,'paid','10 days');await sub(A,lapsed,'expired','-5 days');await sub(A,optout,'paid','10 days');await sub(A,quiet,'paid','10 days');
 await q('INSERT INTO notification_preferences(organisation_id,seller_id,customer_id,email_enabled) VALUES($1,$2,$3,false)',[A.org,A.seller,quiet]).catch(async()=>{await q('UPDATE notification_preferences SET email_enabled=false WHERE customer_id=$1',[quiet]);});
 const tok=unsubscribeToken(process.env.AUTH_ENCRYPTION_KEY!,A.org,A.seller,'stop@c.test');await unsubscribe(tok);await unsubscribe(tok);
 assert.equal((await q('SELECT count(*)::int n FROM email_optouts WHERE organisation_id=$1',[A.org])).rows[0].n,1,'opting out twice is harmless');
 await assert.rejects(unsubscribe('garbage'),/invalid_link/);await assert.rejects(unsubscribe(tok.replace(/.$/,c=>c==='0'?'1':'0')),/invalid_link/);
 // audiences never include erased, opted-out or e-mail-off people
 assert.equal(await audienceSize(A.actor,'all'),3,'fixture + active + lapsed');assert.equal(await audienceSize(A.actor,'active'),1);assert.equal(await audienceSize(A.actor,'lapsed'),1);assert.equal(await audienceSize(A.actor,'never'),1);
 await assert.rejects(audienceSize(A.actor,'constructor'),/invalid_message/);await assert.rejects(audienceSize({...A.actor,userId:A.cuser},'all'),/forbidden/);
 // templates
 await assert.rejects(saveTemplate({...A.actor,userId:A.cuser},'x',{subject:'s',body:'b'}),/forbidden/);
 await saveTemplate(A.actor,'Welcome',{subject:'Hello {{name}}',body:'Thanks for joining, {{name}}.'});await saveTemplate(A.actor,'Welcome',{subject:'Hello again',body:'Updated'});
 let t=await listTemplates(A.actor);assert.equal(t.length,1);assert.equal(t[0].subject,'Hello again');assert.equal((await listTemplates(B.actor)).length,0,'templates are per seller');
 for(let i=0;i<19;i++)await saveTemplate(A.actor,'T'+i,{subject:'s',body:'b'});await assert.rejects(saveTemplate(A.actor,'one too many',{subject:'s',body:'b'}),/too_many_templates/);
 await deleteTemplate(B.actor,t[0].id);assert.equal((await listTemplates(A.actor)).length,20,'another seller cannot delete it');await deleteTemplate(A.actor,t[0].id);assert.equal((await listTemplates(A.actor)).length,19);
 // sending needs the seller's own verified mail server (never the platform's)
 await assert.rejects(startBroadcast(A.actor,{subject:'Hi',body:'Hello',segment:'all'}),/own_email_required/);
 await saveSellerSmtp(A.actor,{host:'smtp.a.example',port:587,username:'u',password:'S3cret-Pass-word!',fromAddress:'hello@a.example',fromName:'Shop A'});
 assert.equal((await testSellerSmtp(A.actor,{lookup:pub,mailer})).ok,true);await setSellerSmtpEnabled(A.actor,true);sent=[];
 await assert.rejects(startBroadcast({...A.actor,userId:A.cuser},{subject:'Hi',body:'Hello',segment:'all'}),/forbidden/);
 await assert.rejects(startBroadcast(A.actor,{subject:'Hi\nBcc:x',body:'Hello',segment:'all'}),/invalid_message/);
 const b1=await startBroadcast(A.actor,{subject:'News for {{name}}',body:'Hello {{name}}, we have news.',segment:'all'});assert.equal(b1.recipients,3);
 await assert.rejects(startBroadcast(A.actor,{subject:'Again',body:'x',segment:'all'}),/already_sending/);
 // someone opts out after it was queued: they are skipped at send time
 const lateTok=unsubscribeToken(process.env.AUTH_ENCRYPTION_KEY!,A.org,A.seller,'lapsed@c.test');await unsubscribe(lateTok);
 assert.equal(await processBroadcasts({mailer,lookup:pub,batch:2}),2,'sends in small batches');assert.equal((await listBroadcasts(A.actor))[0].waiting,1);
 await processBroadcasts({mailer,lookup:pub,batch:2});const done=(await listBroadcasts(A.actor))[0];assert.equal(done.state,'done');assert.equal(done.sent,2);assert.equal(done.skipped,1);
 assert.equal(sent.length,2);for(const m of sent){assert.match(m.text,/Stop these emails: https:\/\/shop\.example\.test\/unsubscribe\?t=/);assert.ok(!/@deleted\.invalid|stop@c\.test|quiet@c\.test|lapsed@c\.test/.test(m.to));assert.match(m.from,/hello@a\.example/);}
 assert.ok(sent.some(m=>m.subject==='News for Ann Active'||m.subject==='News for Fixture customer'),'names are filled in');
 // a failing mail server marks failures without losing the broadcast
 fail=true;await q("UPDATE broadcasts SET created_at=now()-interval '2 days' WHERE organisation_id=$1",[A.org]);
 const b2=await startBroadcast(A.actor,{subject:'Offer',body:'Half price',segment:'active'});assert.equal(b2.recipients,1);await processBroadcasts({mailer,lookup:pub});
 const f=(await listBroadcasts(A.actor)).find(x=>x.id===b2.id)!;assert.equal(f.failed,1);assert.equal(f.state,'done');fail=false;
 // cancel, daily limit, and isolation between sellers
 const b3=await startBroadcast(A.actor,{subject:'Cancel me',body:'x',segment:'all'});await cancelBroadcast(B.actor,b3.id);assert.equal((await listBroadcasts(A.actor)).find(x=>x.id===b3.id)!.state,'sending','another seller cannot cancel it');
 await cancelBroadcast(A.actor,b3.id);const c3=(await listBroadcasts(A.actor)).find(x=>x.id===b3.id)!;assert.equal(c3.state,'cancelled');assert.equal(c3.waiting,0);assert.equal(await processBroadcasts({mailer,lookup:pub}),0,'nothing more is sent after cancelling');
 const b4=await startBroadcast(A.actor,{subject:'Third today',body:'x',segment:'all'});await cancelBroadcast(A.actor,b4.id);
 await assert.rejects(startBroadcast(A.actor,{subject:'Fourth today',body:'x',segment:'all'}),/rate_limited/);
 assert.equal((await listBroadcasts(B.actor)).length,0);
 console.log('Broadcast e-mail checks passed');
}finally{
 for(const t of [A,B])for(const tb of ['broadcast_recipients','broadcasts','email_templates','email_optouts','seller_smtp','notification_preferences'])await q('DELETE FROM '+tb+' WHERE organisation_id=$1',[t.org]).catch(()=>{});
 await A.cleanup();await B.cleanup();await pool.end();
}
