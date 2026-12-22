import test from 'node:test';
import assert from 'node:assert/strict';
import {addressPrivate,resolvePublic,ipv4Private,ipv6Private} from '../packages/domain/network.ts';
import {validateSmtp,transportOptions,smtpErrorCode,formatFrom,emailValid} from '../packages/domain/smtp.ts';
const ok={host:'SMTP.Example.com',port:587,username:'u',password:'p',fromAddress:'hello@example.com',fromName:'Acme "Streams"\n'};
test('private, loopback, link-local and metadata addresses are refused',()=>{
 for(const ip of ['127.0.0.1','10.1.2.3','172.16.0.1','172.31.255.255','192.168.1.1','169.254.169.254','100.64.0.1','0.0.0.0','224.0.0.1','255.255.255.255','198.18.0.1','::1','::','fe80::1','fd00::1','fc00::1','::ffff:127.0.0.1','::ffff:10.0.0.1','::ffff:7f00:1','2001:db8::1','ff02::1','::7f00:1','::10.0.0.1','fec0::1','2002:7f00:1::1','2001::1','3fff:1::1','64:ff9b::a00:1','100::1'])assert.equal(addressPrivate(ip),true,ip);
 for(const ip of ['8.8.8.8','1.1.1.1','93.184.216.34','172.15.0.1','172.32.0.1','2606:4700:4700::1111','2001:4860:4860::8888','2a00:1450:4009::1'])assert.equal(addressPrivate(ip),false,ip);
 assert.equal(ipv4Private('999.1.1.1'),true,'malformed is refused');assert.equal(ipv6Private('[::1]'),true);
});
test('only host names that resolve to public addresses are usable, and the vetted address is the one connected to',async()=>{
 assert.equal(await resolvePublic('mail.example.com',async()=>[{address:'93.184.216.34',family:4}]),'93.184.216.34');
 await assert.rejects(resolvePublic('mail.example.com',async()=>[{address:'93.184.216.34',family:4},{address:'10.0.0.5',family:4}]),/host_not_public/,'one private answer is enough to refuse');
 await assert.rejects(resolvePublic('internal.example.com',async()=>[{address:'127.0.0.1',family:4}]),/host_not_public/);
 assert.equal(await resolvePublic('relay.internal.example',async()=>[{address:'10.0.0.5',family:4}],true),'10.0.0.5','operator opt-in for private relays');
 for(const bad of ['127.0.0.1','::1','[::1]','a b','','..bad'])await assert.rejects(resolvePublic(bad,async()=>[{address:'8.8.8.8',family:4}]),/invalid_host|host_must_be_a_name/,bad);
 await assert.rejects(resolvePublic('nx.example.com',async()=>[]),/host_not_found/);
 const o=await transportOptions({host:'mail.example.com',port:587,username:'u',password:'p',fromName:'',fromAddress:'a@example.com'},async()=>[{address:'93.184.216.34',family:4}]);
 assert.equal(o.host,'93.184.216.34');assert.equal(o.tls.servername,'mail.example.com');assert.equal(o.requireTLS,true);assert.equal(o.secure,false);assert.equal(o.tls.rejectUnauthorized,true);
 assert.equal((await transportOptions({host:'mail.example.com',port:465,username:'u',password:'p',fromName:'',fromAddress:'a@example.com'},async()=>[{address:'93.184.216.34',family:4}])).secure,true);
});
test('settings are validated: names only, encrypted ports only, clean sender',()=>{
 const v=validateSmtp(ok);assert.equal(v.host,'smtp.example.com');assert.equal(v.fromName,'Acme Streams');
 for(const bad of [{host:'localhost'},{host:'127.0.0.1'},{host:'smtp'},{host:'a b.com'},{host:'x'.repeat(260)+'.com'}])assert.throws(()=>validateSmtp({...ok,...bad}),/invalid_smtp_host/);
 for(const port of [25,80,0,5870])assert.throws(()=>validateSmtp({...ok,port}),/invalid_smtp_port/);
 assert.throws(()=>validateSmtp({...ok,username:''}),/invalid_smtp_credentials/);assert.throws(()=>validateSmtp({...ok,username:'u\r\nRCPT TO:x'}),/invalid_smtp_credentials/);
 for(const f of ['bad','a@b','a b@example.com','a@example.com\r\nBcc: x@y.com','<a@example.com>'])assert.throws(()=>validateSmtp({...ok,fromAddress:f}),/invalid_from_address/,f);
 assert.throws(()=>validateSmtp({...ok,replyTo:'nope'}),/invalid_reply_to/);assert.equal(formatFrom('Acme','a@example.com'),'"Acme" <a@example.com>');assert.equal(emailValid('x@example.com'),true);
});
test('errors become short fixed codes; server text never leaks',()=>{
 assert.equal(smtpErrorCode(Object.assign(Error('Invalid login: 535 secret details'),{code:'EAUTH',responseCode:535})),'authentication_failed');
 assert.equal(smtpErrorCode(Object.assign(Error('x'),{code:'ETIMEDOUT'})),'cannot_connect');assert.equal(smtpErrorCode(Error('self signed certificate')),'tls_failed');
 assert.equal(smtpErrorCode(Object.assign(Error('550 password=hunter2'),{responseCode:550})),'sender_or_recipient_rejected');assert.equal(smtpErrorCode(Error('host_not_public')),'host_not_public');assert.equal(smtpErrorCode(Error('weird 123')),'send_failed');
});
