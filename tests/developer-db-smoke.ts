import assert from 'node:assert/strict';
import {randomUUID,randomBytes} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
process.env.AUTH_ENCRYPTION_KEY=randomBytes(32).toString('hex');
const D=await import('../packages/db/developer.ts');const {verifySignature}=await import('../packages/domain/webhooks.ts');const {mkTenant}=await import('./support/tenant.ts');
await migrate();const q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);const pub=async()=>[{address:'93.184.216.34',family:4}];const priv=async()=>[{address:'10.0.0.7',family:4}];
try{
 // ---- API tokens: shown once, stored hashed, read-only, scoped to one seller, revocable
 await assert.rejects(D.createToken({...A.actor,userId:A.cuser},'x'),/forbidden/);
 const raw=await D.createToken(A.actor,'Reporting');assert.match(raw,/^pfx_/);
 const stored=(await q('SELECT * FROM api_tokens WHERE organisation_id=$1',[A.org])).rows[0];assert.ok(!JSON.stringify(stored).includes(raw),'the token itself is not stored');
 const sa=await D.authenticateToken(raw);assert.equal(sa?.organisationId,A.org);assert.equal(await D.authenticateToken('pfx_'+'a'.repeat(32)),null);
 const custs=await D.apiCustomers(sa!);assert.ok(custs.length>=1&&custs.every(c=>typeof c.email==='string'));assert.equal((await D.apiCustomers((await D.authenticateToken(await D.createToken(B.actor,'b')))!)).some(c=>c.id===A.customer),false,'B cannot see A');
 assert.equal((await D.apiCustomers(sa!,{limit:1})).length,1);assert.equal((await D.apiCustomers(sa!,{limit:-5,offset:-1})).length>=1,true,'bad paging values are clamped');
 assert.equal((await D.apiMe(sa!)).scope,'read');
 await D.revokeToken(B.actor,stored.id);assert.ok(await D.authenticateToken(raw),'another seller cannot revoke it');await D.revokeToken(A.actor,stored.id);assert.equal(await D.authenticateToken(raw),null,'revoked tokens stop working');
 for(let i=0;i<10;i++)await D.createToken(A.actor,'t'+i);await assert.rejects(D.createToken(A.actor,'one more'),/too_many/);
 // ---- webhook endpoints: public https only, secret shown once and kept encrypted
 await assert.rejects(D.addEndpoint(A.actor,'http://hooks.example.com/x',['payment.settled'],{lookup:pub}),/invalid_webhook_url/);await assert.rejects(D.addEndpoint(A.actor,'https://hooks.example.com/x',['nonsense'],{lookup:pub}),/invalid_form/);
 await assert.rejects(D.addEndpoint({...A.actor,userId:A.cuser},'https://hooks.example.com/x',['payment.settled'],{lookup:pub}),/forbidden/);
 const ep=await D.addEndpoint(A.actor,'https://hooks.example.com/in',['payment.settled','customer.created'],{lookup:pub});await assert.rejects(D.addEndpoint(A.actor,'https://inside.example.com/in',['payment.settled'],{lookup:priv}),/host_not_public/,'a name that points inside the network is refused');
 assert.match(ep.secret,/^whsec_/);assert.ok(!JSON.stringify((await q('SELECT * FROM webhook_endpoints WHERE organisation_id=$1',[A.org])).rows).includes(ep.secret));
 // ---- events are generated from new activity only (no backfill), then delivered signed, with retries
 await q("UPDATE webhook_cursors SET at=now()-interval '1 hour',floor_at=now()-interval '1 hour' WHERE organisation_id=$1",[A.org]);
 const newCust=await A.extraCustomer('new@c.test','New');await q("UPDATE customer_accounts SET created_at=now()-interval '5 minutes' WHERE id=$1",[newCust]);
 await D.scanWebhookEvents();await D.scanWebhookEvents();
 const qd=(await q("SELECT event_type,payload FROM webhook_deliveries WHERE organisation_id=$1 ORDER BY created_at",[A.org])).rows;assert.ok(qd.some(x=>x.event_type==='customer.created'&&x.payload.includes('new@c.test')));assert.equal(qd.filter(x=>x.event_type==='customer.created'&&x.payload.includes('new@c.test')).length,1,'scanning twice does not duplicate an event');
 const calls:any[]=[];let status=500;const post=async(url:string,body:string,h:Record<string,string>)=>{calls.push({url,body,h});return status;};
 await D.deliverWebhooks({post,lookup:pub});assert.ok(calls.length>=1);const c=calls[0];assert.equal(c.url,'https://hooks.example.com/in');
 assert.ok(verifySignature(ep.secret,c.h['X-PlixFen-Timestamp'],c.body,c.h['X-PlixFen-Signature']),'the receiver can verify the signature');assert.ok(c.h['X-PlixFen-Delivery']&&c.h['X-PlixFen-Event']);
 let row=(await q("SELECT state,attempts,last_error FROM webhook_deliveries WHERE organisation_id=$1 AND event_type='customer.created'",[A.org])).rows[0];assert.deepEqual([row.state,row.attempts,row.last_error],['queued',1,'http_500'],'a failure is retried later');
 assert.equal(await D.deliverWebhooks({post,lookup:pub}),0,'not retried before its time');
 await q("UPDATE webhook_deliveries SET next_attempt_at=now() WHERE organisation_id=$1",[A.org]);status=200;await D.deliverWebhooks({post,lookup:pub});
 row=(await q("SELECT state FROM webhook_deliveries WHERE organisation_id=$1 AND event_type='customer.created'",[A.org])).rows[0];assert.equal(row.state,'sent');assert.equal((await q('SELECT failures FROM webhook_endpoints WHERE organisation_id=$1',[A.org])).rows[0].failures,0,'success resets the failure count');
 // gives up after the last retry; switches the endpoint off after repeated failures
 await q("UPDATE webhook_deliveries SET state='queued',attempts=6,next_attempt_at=now() WHERE organisation_id=$1 AND event_type='customer.created'",[A.org]);status=503;await D.deliverWebhooks({post,lookup:pub,batch:50});
 assert.equal((await q("SELECT state FROM webhook_deliveries WHERE organisation_id=$1 AND event_type='customer.created'",[A.org])).rows[0].state,'abandoned');
 await q('UPDATE webhook_endpoints SET failures=29 WHERE organisation_id=$1',[A.org]);await D.queueTest(A.actor,ep.id);await D.deliverWebhooks({post,lookup:pub});
 const off=(await q('SELECT enabled,disabled_reason FROM webhook_endpoints WHERE organisation_id=$1',[A.org])).rows[0];assert.equal(off.enabled,false);assert.match(off.disabled_reason,/repeated failures/);
 await assert.rejects(D.queueTest(B.actor,ep.id),/forbidden/);
 // ---- the real sender refuses names that point inside the network, and never follows through to private addresses
 await assert.rejects(D.safePost('https://evil.example.com/x','{}',{},{lookup:priv,allowPrivate:false}),/host_not_public/);
 await assert.rejects(D.safePost('https://127.0.0.1/x','{}',{},{lookup:pub,allowPrivate:false}),/host_must_be_a_name/);
 // another seller cannot see or remove these
 assert.equal((await D.listEndpoints(B.actor)).length,0);await D.removeEndpoint(B.actor,ep.id);assert.equal((await D.listEndpoints(A.actor)).length,1);await D.removeEndpoint(A.actor,ep.id);assert.equal((await q('SELECT count(*)::int n FROM webhook_deliveries WHERE organisation_id=$1',[A.org])).rows[0].n,0,'deliveries go with the endpoint');
 console.log('Developer tools checks passed');
}finally{
 for(const t of [A,B])for(const tb of ['webhook_deliveries','webhook_endpoints','api_tokens'])await q('DELETE FROM '+tb+' WHERE organisation_id=$1',[t.org]).catch(()=>{});
 await A.cleanup();await B.cleanup();await pool.end();
}
