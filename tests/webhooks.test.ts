import test from 'node:test';import assert from 'node:assert/strict';import {validateWebhookUrl,signPayload,verifySignature,newToken,bearer,looksLikeToken,retryDelayMinutes,isEvent,hashToken} from '../packages/domain/webhooks.ts';
test('webhook addresses must be https to a public name',()=>{
 assert.equal(validateWebhookUrl('https://hooks.example.com/in?x=1'),'https://hooks.example.com/in?x=1');assert.equal(validateWebhookUrl('https://hooks.example.com:8443/in'),'https://hooks.example.com:8443/in');
 for(const bad of ['http://hooks.example.com/','https://user:pw@hooks.example.com/','https://127.0.0.1/','https://10.0.0.5/x','https://[::1]/','https://localhost/','https://hooks.example.com:22/','https://hooks.example.com/#f','javascript:alert(1)','ftp://x.example.com','not a url','','https://x.example.com/'+'a'.repeat(300)])assert.throws(()=>validateWebhookUrl(bad),/invalid_webhook_url/,bad);
});
test('signatures verify, and fail on any change or an old timestamp',()=>{
 const body='{"a":1}',ts=String(Math.floor(Date.now()/1000)),sig=signPayload('whsec_x',ts,body);
 assert.ok(verifySignature('whsec_x',ts,body,sig));assert.ok(!verifySignature('whsec_y',ts,body,sig));assert.ok(!verifySignature('whsec_x',ts,body+' ',sig));assert.ok(!verifySignature('whsec_x',ts,body,sig.replace(/.$/,c=>c==='0'?'1':'0')));
 const old=String(Math.floor(Date.now()/1000)-3600);assert.ok(!verifySignature('whsec_x',old,body,signPayload('whsec_x',old,body)),'replays outside the window fail');assert.ok(!verifySignature('whsec_x','abc',body,sig));
});
test('retries back off and eventually stop',()=>{assert.equal(retryDelayMinutes(1),1);assert.equal(retryDelayMinutes(6),1440);assert.equal(retryDelayMinutes(7),null);});
test('api tokens: shape, hashing and header parsing',()=>{
 const t=newToken();assert.ok(looksLikeToken(t.raw));assert.equal(t.hash,hashToken(t.raw));assert.notEqual(t.raw,t.hash);assert.equal(t.prefix,t.raw.slice(0,8));assert.notEqual(newToken().raw,t.raw);
 assert.equal(bearer('Bearer '+t.raw),t.raw);for(const bad of [undefined,'','Bearer','Bearer x','bearer '+t.raw,'Basic '+t.raw,'Bearer '+t.raw+' extra','Bearer pfx_short'])assert.equal(bearer(bad as any),null,String(bad));
});
test('events are a closed list',()=>{assert.ok(isEvent('payment.settled'));for(const x of ['constructor','__proto__','','payment.*'])assert.ok(!isEvent(x));});
