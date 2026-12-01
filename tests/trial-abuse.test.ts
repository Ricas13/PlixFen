import test from 'node:test';import assert from 'node:assert/strict';import {emailKey} from '../packages/domain/trial-abuse.ts';
test('aliases of one mailbox share a key',()=>{
 assert.equal(emailKey('Jo.Smith+promo@Gmail.com'),'josmith@gmail.com');assert.equal(emailKey('j.o.smith@googlemail.com'),'josmith@gmail.com');
 assert.equal(emailKey('a+b@example.com'),'a@example.com');assert.equal(emailKey(' A@Example.com '),'a@example.com');
});
test('different people stay different',()=>{
 assert.notEqual(emailKey('a@example.com'),emailKey('b@example.com'));assert.notEqual(emailKey('a.b@example.com'),emailKey('ab@example.com'));assert.notEqual(emailKey('a@x.com'),emailKey('a@y.com'));
});
test('odd input never throws',()=>{for(const x of ['','@','a@','@b','+@x.com','constructor'])assert.equal(typeof emailKey(x),'string');});
