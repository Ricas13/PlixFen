import test from 'node:test';import assert from 'node:assert/strict';import {validateMessage,render,footer,unsubscribeToken,readUnsubscribeToken,isSegment} from '../packages/domain/broadcast.ts';
const K='ab'.repeat(32);
test('messages are validated',()=>{
 assert.deepEqual(validateMessage({subject:' Hi ',body:'Hello\r\nthere '}),{subject:'Hi',body:'Hello\nthere'});
 for(const bad of [{subject:'',body:'x'},{subject:'x',body:''},{subject:'a\nBcc: evil@x.test',body:'x'},{subject:'x'.repeat(151),body:'x'},{subject:'x',body:'x'.repeat(5001)},{subject:'x',body:'a\x00b'}])assert.throws(()=>validateMessage(bad),/invalid_message/);
});
test('only {{name}} is a placeholder',()=>{assert.equal(render('Hi {{name}} / {{ NAME }} / {{secret}}',{name:'Ann'}),'Hi Ann / Ann / ');assert.equal(render('Hi {{name}}',{name:''}),'Hi there');});
test('segments are a closed list',()=>{for(const s of ['all','active','lapsed','never'])assert.ok(isSegment(s));for(const s of ['constructor','__proto__','','ALL','all; DROP TABLE x'])assert.ok(!isSegment(s),s);});
test('every message carries a way to stop',()=>{assert.match(footer('Joe','https://x.test/unsubscribe?t=1'),/Stop these emails: https:\/\/x\.test\/unsubscribe\?t=1/);});
test('unsubscribe links are signed and tamper-proof',()=>{
 const t=unsubscribeToken(K,'org1','sel1','Ann@Example.com');assert.deepEqual(readUnsubscribeToken(K,t),{org:'org1',seller:'sel1',email:'ann@example.com'});
 assert.equal(readUnsubscribeToken('cd'.repeat(32),t),null,'another key');
 const [b,m]=t.split('.');const forged=Buffer.from(JSON.stringify(['org1','sel1','victim@example.com'])).toString('base64url')+'.'+m;assert.equal(readUnsubscribeToken(K,forged),null,'changed email');
 for(const bad of ['','x','a.b','.'+'0'.repeat(64),b+'.'+'z'.repeat(64),'x'.repeat(700)+'.'+'0'.repeat(64),null as any,undefined as any])assert.equal(readUnsubscribeToken(K,bad),null);
});
