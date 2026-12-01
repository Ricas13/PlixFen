import test from 'node:test';
import assert from 'node:assert/strict';
import {validateHostname,checkDns,challengeName,hostOnly,newToken,type Resolver} from '../packages/domain/custom-domains.ts';
const T='plixfen-verify='+'a'.repeat(32);
const dns=(o:Partial<{txt:string[][];cname:string[];a:string[];aaaa:string[]}>):Resolver=>({resolveTxt:async()=>{if(!o.txt)throw Object.assign(Error('ENOTFOUND'),{code:'ENOTFOUND'});return o.txt;},resolveCname:async()=>{if(!o.cname)throw Error('ENODATA');return o.cname;},resolve4:async()=>o.a??[],resolve6:async()=>o.aaaa??[]});
test('hostnames are normalised and unsafe names refused',()=>{
 assert.equal(validateHostname(' Shop.Example.COM. '),'shop.example.com');assert.equal(validateHostname('xn--bcher-kva.example'+'.de'),'xn--bcher-kva.example.de');
 for(const bad of ['','localhost','shop','1.2.3.4','a..b.com','-a.example.com','a-.example.com','exa_mple.com','shop.local','x.internal','http://a.com','a.com/path','a b.com','a.c0m','a.123','x'.repeat(64)+'.com'])assert.throws(()=>validateHostname(bad),/invalid_domain/,bad);
 assert.throws(()=>validateHostname('plix.example.org','plix.example.org'),/domain_reserved/);assert.throws(()=>validateHostname('evil.plix.example.org','plix.example.org'),/domain_reserved/);assert.equal(validateHostname('plix.example.org.evil.com','plix.example.org'),'plix.example.org.evil.com');
});
test('ownership needs the TXT token and routing needs the CNAME or only our addresses',async()=>{
 const cfg={target:'domains.plix.test',ips:['203.0.113.10']};
 assert.deepEqual(await checkDns('s.example.com',T,dns({txt:[[T]],cname:['Domains.Plix.test.']}),cfg),{txt:true,routed:true,detail:'TXT ok, routing ok (CNAME)'});
 assert.equal((await checkDns('s.example.com',T,dns({txt:[['plixfen-verify=','a'.repeat(32)]],a:['203.0.113.10']}),cfg)).routed,true,'split TXT chunks and A routing');
 assert.equal((await checkDns('s.example.com',T,dns({txt:[[T]],a:['203.0.113.10','198.51.100.7']}),cfg)).routed,false,'an A record pointing elsewhere is not enough');
 assert.equal((await checkDns('s.example.com',T,dns({txt:[['plixfen-verify='+'b'.repeat(32)]],cname:['domains.plix.test']}),cfg)).txt,false,'wrong token');
 assert.equal((await checkDns('s.example.com',T,dns({cname:['domains.plix.test']}),cfg)).txt,false,'missing TXT is a result, not an error');
 await assert.rejects(checkDns('s.example.com',T,dns({}),{}),/custom_domains_not_configured/);
});
test('helpers',()=>{assert.equal(challengeName('a.b.com'),'_plixfen-challenge.a.b.com');assert.equal(hostOnly('Shop.Example.com:443'),'shop.example.com');assert.equal(hostOnly('a.com/evil'),'');assert.equal(hostOnly(undefined),'');assert.match(newToken(new Uint8Array(16)),/^plixfen-verify=[a-f0-9]{32}$/);});
