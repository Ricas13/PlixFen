import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import http from 'node:http';
import pg from 'pg';
// Multi-node behaviour: several independent server processes against one database, as behind a load balancer.
// Self-contained (starts its own nodes on ports 3101-3103), so it does not disturb a running server.
const R=()=>randomUUID(),db=new pg.Pool({max:2}),q=(s,a=[])=>db.query(s,a);
const K1=randomBytes(32).toString('hex'),K2=randomBytes(32).toString('hex');
const nodes=[];
const start=(name,port,env={})=>{const out=[];const p=spawn(process.execPath,['--experimental-strip-types','apps/web/admin.ts'],{env:{...process.env,HOST:'127.0.0.1',PORT:String(port),INSTANCE_ID:name,TRUSTED_PROXY_HOPS:'1',DRAIN_SECONDS:'2',BOOTSTRAP_EMAIL:'',BOOTSTRAP_PASSWORD:'',MEDIA_ENCRYPTION_KEY:K1,...env},stdio:['ignore','pipe','pipe']});p.stdout.on('data',d=>out.push(String(d)));p.stderr.on('data',d=>out.push(String(d)));const n={name,port,p,out,exit:new Promise(r=>p.on('exit',(c)=>r(c)))};nodes.push(n);return n;};
const req=(port,method,path,{cookie,form,ip}={})=>new Promise((resolve,reject)=>{const body=form?new URLSearchParams(form).toString():undefined;const r=http.request({host:'127.0.0.1',port,method,path,agent:false,headers:{Host:'127.0.0.1:'+port,Connection:'close',...(cookie?{Cookie:cookie}:{}),...(ip?{'X-Forwarded-For':ip}:{}),...(body?{'Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(body),Origin:'http://127.0.0.1:'+port}:{})}},res=>{let b='';res.on('data',d=>b+=d);res.on('end',()=>resolve({status:res.statusCode,body:b}));});r.on('error',reject);if(body)r.write(body);r.end();});
const until=async(fn,ms=40000)=>{const t=Date.now();for(;;){try{const v=await fn();if(v)return v;}catch{}if(Date.now()-t>ms)throw Error('timeout');await new Promise(r=>setTimeout(r,200));}};
const up=n=>until(async()=>(await req(n.port,'GET','/health')).status===200);
let org,seller,user,key;
try{
 // 1. Two nodes starting at the same instant (migrations and bootstrap must not race); the first sets the platform key fingerprint.
 const a=start('node-a',3101,{ACCEPT_KEY_CHANGE:'true'}),b=start('node-b',3102,{ACCEPT_KEY_CHANGE:'true'});await up(a);await up(b);
 const ha=JSON.parse((await req(3101,'GET','/health')).body),hb=JSON.parse((await req(3102,'GET','/health')).body);assert.deepEqual([ha.instance,hb.instance],['node-a','node-b']);assert.equal(ha.databaseConnected,true);
 // 2. A session created through one node is valid on every node (sessions live in the database).
 org=R();seller=R();user=R();const raw=randomBytes(32).toString('hex');key=createHash('sha256').update(raw).digest('hex');
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'HA']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[user,user+'@example.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[org,seller,user]);
 await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[key,randomBytes(32).toString('hex'),org,seller,user]);const cookie='plixfen_session='+raw;
 for(const n of [a,b])assert.equal((await req(n.port,'GET','/security',{cookie})).status,200,'session accepted on '+n.name);
 // 3. Login throttling is shared: failures on both nodes add up, and either node then refuses further attempts from that address.
 const ip='203.0.113.'+(1+Math.floor(Math.random()*250));const bad=(port)=>req(port,'POST','/login',{ip,form:{email:'nobody@example.test',password:'wrong-password-123'}});
 for(let i=0;i<5;i++)assert.equal((await bad(3101)).status,401);for(let i=0;i<5;i++)assert.equal((await bad(3102)).status,401);
 assert.equal((await bad(3101)).status,429,'node A sees the failures made on node B');assert.equal((await bad(3102)).status,429);
 assert.equal((await req(3101,'GET','/login',{ip:'198.51.100.7'})).status,200,'other addresses are unaffected');
 // 4. A node whose encryption key differs from the platform's refuses to start (instead of failing later on stored credentials).
 const c=start('node-c',3103,{MEDIA_ENCRYPTION_KEY:K2});const code=await Promise.race([c.exit,new Promise(r=>setTimeout(()=>r('still-running'),30000))]);assert.notEqual(code,'still-running');assert.notEqual(code,0);assert.match(c.out.join(''),/encryption_key_mismatch:media/);
 // 5. Draining: the load balancer is told to stop (503) while the node still serves requests; the other node keeps everything running.
 a.p.kill('SIGTERM');await until(async()=>(await req(3101,'GET','/health')).status===503,5000);
 assert.equal((await req(3101,'GET','/login')).status,200,'in-flight and late requests are still served while draining');assert.equal((await req(3102,'GET','/health')).status,200);
 assert.equal(await Promise.race([a.exit,new Promise(r=>setTimeout(()=>r('late'),15000))]),0,'node A exits cleanly after the drain');
 await assert.rejects(req(3101,'GET','/health'),'node A is gone');
 assert.equal((await req(3102,'GET','/security',{cookie})).status,200,'the session keeps working on the remaining node');
 console.log('High availability: shared sessions and throttles, concurrent start, key-mismatch guard and graceful drain verified across separate nodes');
}finally{
 for(const n of nodes)n.p.kill('SIGKILL');
 try{if(user){await q('DELETE FROM web_sessions WHERE user_id=$1',[user]);await q('DELETE FROM memberships WHERE user_id=$1',[user]);await q('DELETE FROM users WHERE id=$1',[user]);await q('DELETE FROM sellers WHERE organisation_id=$1',[org]);await q('DELETE FROM organisations WHERE id=$1',[org]);}await q("DELETE FROM rate_limits WHERE key LIKE 'login:203.0.113.%'");}catch{}
 await db.end();
}
