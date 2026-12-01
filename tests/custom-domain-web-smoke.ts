import assert from 'node:assert/strict';
import http from 'node:http';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {hashPassword} from '../packages/domain/passwords.ts';
// Requests a seller's custom domain over HTTP with a real Host header. Server on :3000.
await migrate();
const R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const req=(host:string,method:string,path:string,opts:{cookie?:string;form?:Record<string,string>}={})=>new Promise<{status:number;body:string;cookie:string}>((resolve,reject)=>{
 const body=opts.form?new URLSearchParams(opts.form).toString():undefined;
 const r=http.request({host:'127.0.0.1',port:3000,method,path,headers:{Host:host,...(opts.cookie?{Cookie:opts.cookie}:{}),...(body?{'Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(body),Origin:'http://'+host}:{})}},res=>{let b='';res.on('data',d=>b+=d);res.on('end',()=>resolve({status:res.statusCode!,body:b,cookie:String(res.headers['set-cookie']?.[0]??'')}));});
 r.on('error',reject);if(body)r.write(body);r.end();});
const A=R(),B=R(),sa=R(),sb=R(),pw='correct horse battery staple 42',hash=await hashPassword(pw);
const mk=async(org:string,seller:string,role:string,withPassword=true)=>{const u=R();await q('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',[u,u+'@example.test',withPassword?hash:null]);await q('INSERT INTO memberships VALUES($1,$2,$3,$4)',[org,seller,u,role]);const raw=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[createHash('sha256').update(raw).digest('hex'),randomBytes(32).toString('hex'),org,seller,u]);return {email:u+'@example.test',cookie:'plixfen_session='+raw};};
try{
 for(const [o,s,n] of [[A,sa,'A'],[B,sb,'B']] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Dom '+n]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);}
 await q("INSERT INTO seller_branding(organisation_id,seller_id,display_name,accent_hex) VALUES($1,$2,'Acme Streams','#0866e8')",[A,sa]);
 const adminA=await mk(A,sa,'admin'),custA=await mk(A,sa,'customer'),custB=await mk(B,sb,'customer');
 const host='shop-'+R().slice(0,8)+'.example.com',token='plixfen-verify='+'a'.repeat(32);
 await q("INSERT INTO custom_domains(organisation_id,seller_id,id,hostname,token,state) VALUES($1,$2,$3,$4,$5,'active')",[A,sa,R(),host,token]);
 // Public storefront at the domain root; no redirect to the platform login.
 let r=await req(host,'GET','/');assert.equal(r.status,200);assert.match(r.body,/Acme Streams/);
 r=await req(host+':3000','GET','/');assert.equal(r.status,200,'a port in the Host header is ignored');
 // Only this seller's storefront; platform, webhook, metrics and internal paths do not exist on a custom domain.
 assert.equal((await req(host,'GET','/shop/'+sb)).status,404);assert.equal((await req(host,'GET','/shop/'+sa)).status,200);
 for(const p of ['/platform','/platform/finance','/metrics','/ready','/internal/tls-allowed','/webhooks/stripe/test'])assert.equal((await req(host,'GET',p)).status,404,p);
 assert.equal((await req(host,'POST','/shop/'+sb+'/register',{form:{name:'x',email:'x@example.test',password:'x'.repeat(20)}})).status,404,'cannot register with another seller via this domain');
 // Staff sessions are not accepted on the domain, even with a valid cookie: the visitor just sees the storefront.
 r=await req(host,'GET','/',{cookie:adminA.cookie});assert.match(r.body,/Acme Streams/);assert.ok(!/Operations|Media servers/.test(r.body),'no admin interface');
 assert.equal((await req(host,'GET','/servers',{cookie:adminA.cookie})).status,303,'admin pages redirect to login');
 // ...while the same staff session still works on the platform host.
 assert.equal((await req('127.0.0.1:3000','GET','/servers',{cookie:adminA.cookie})).status,200);
 // Customers of this seller are accepted; customers of other sellers are not.
 assert.equal((await req(host,'GET','/security',{cookie:custA.cookie})).status,200,'this seller\'s customer is signed in');assert.notEqual((await req(host,'GET','/security',{cookie:custA.cookie})).status,303);
 assert.equal((await req(host,'GET','/security',{cookie:custB.cookie})).status,303,'another seller\'s customer has no session here');
 // Login on the domain: only this seller's customers.
 for(const who of [adminA,custB])assert.equal((await req(host,'POST','/login',{form:{email:who.email,password:pw}})).status,401,'staff and other sellers\' customers cannot sign in here');
 r=await req(host,'POST','/login',{form:{email:custA.email,password:pw}});assert.equal(r.status,303);assert.match(r.cookie,/plixfen_session=/);
 assert.equal((await req('127.0.0.1:3000','POST','/login',{form:{email:adminA.email,password:pw}})).status,303,'staff still sign in on the platform host');
 // Unknown hosts behave as the platform; the TLS ask endpoint is closed without its token.
 assert.equal((await req('unknown-'+R().slice(0,6)+'.example.com','GET','/login')).status,200);assert.equal((await req('127.0.0.1:3000','GET','/internal/tls-allowed?domain='+host)).status,404);
 console.log('Custom domain routing, customer-only sessions, login restriction and blocked platform paths verified');
}finally{await pool.end();}
