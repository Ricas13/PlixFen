import test from 'node:test';
import assert from 'node:assert/strict';
import {clientAddress} from '../apps/web/client-ip.ts';
test('without trusted proxies the header is ignored',()=>{assert.equal(clientAddress('10.0.0.1','1.2.3.4',0),'10.0.0.1');assert.equal(clientAddress(undefined,undefined,0),'unknown');});
test('one trusted proxy uses the last entry, ignoring client-supplied values',()=>{
 assert.equal(clientAddress('10.0.0.1','1.2.3.4',1),'1.2.3.4');assert.equal(clientAddress('10.0.0.1','6.6.6.6, 1.2.3.4',1),'1.2.3.4');
});
test('two hops use the second from the right; malformed or missing entries fall back safely',()=>{
 assert.equal(clientAddress('10.0.0.1','9.9.9.9, 1.2.3.4, 10.0.0.2',2),'1.2.3.4');assert.equal(clientAddress('10.0.0.1','1.2.3.4',2),'10.0.0.1');assert.equal(clientAddress('10.0.0.1','evil;drop',1),'10.0.0.1');assert.equal(clientAddress('10.0.0.1',['6.6.6.6','1.2.3.4'],1),'1.2.3.4');assert.equal(clientAddress('10.0.0.1','1.2.3.4',9),'10.0.0.1');
});
