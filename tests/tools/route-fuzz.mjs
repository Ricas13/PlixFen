// Route fuzzer: every route x every role (admin, reseller, customer, signed out) x hostile inputs. Malformed input must be answered with a 4xx, never a 5xx, hang or crash.
//   node tests/tools/route-fuzz.mjs        (server on :3000; FUZZ_ROUNDS=n for the number of random POSTs per route and role)
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import pg from 'pg';
const db=new pg.Pool({max:2}),q=(s,a=[])=>db.query(s,a);
const src=readFileSync('apps/web/admin.ts','utf8');
const paths=new Set([...src.matchAll(/path===\x27(\/[a-z0-9_\/\-.]*)\x27/g)].map(m=>m[1]));
for(const p of ['/shop/'+randomUUID(),'/shop/'+randomUUID()+'/register','/exports/customers','/exports/audit','/verify-email','/activate','/reset-password','/forgot-password','/logout','/login','/webhooks/stripe/test','/webhooks/paypal/test/abc'])paths.add(p);
const list=[...paths].filter(p=>!/^\/(health|ready|metrics|styles\.css|ui\.js|theme\.js)$/.test(p));
// sessions
const R=()=>randomUUID();const o=R(),s=R(),rs=R();
await q('INSERT INTO organisations VALUES($1,$2)',[o,'Fuzz']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);await q("INSERT INTO sellers VALUES($1,$2,'reseller')",[o,rs]);
const mk=async(seller,role)=>{const u=R(),raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@fuzz.test']);await q('INSERT INTO memberships VALUES($1,$2,$3,$4)',[o,seller,u,role]);await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '2 hour')",[createHash('sha256').update(raw).digest('hex'),csrf,o,seller,u]);await q('UPDATE web_sessions SET stepped_up_at=now() WHERE user_id=$1',[u]);return {cookie:'plixfen_session='+raw,csrf,role};};
const roles={admin:await mk(s,'admin'),reseller:await mk(rs,'reseller'),customer:await mk(s,'customer'),anon:null};
const evil=['','\u0000','a'.repeat(5000),'../../etc/passwd',"'; DROP TABLE users;--",'<script>alert(1)</script>','-1','0','9'.repeat(40),'NaN','1e999','😀‮','%00','{"a":1}',R(),'null','undefined','__proto__','constructor','true','2026-13-99','  '];
const fields=['name','email','id','key','value','price','currency','provider','server','library','group','plan','version','target','subscription','checkout','customer','text','message','action','days','duration','streams','hours','limit','host','url','password','username','code','reason','amount','kind','mode','step','session','hostname','range','from','to','format','current','otp','token','org','seller','statement','invoice','contract','payment','purchase','execution','destination','source','scope','note','label','secret','api_key','base','external','external_id','units','per','rate_','max','personal','start'];
const send=(role,method,path,body)=>new Promise(res=>{const sess=roles[role];const b=body?new URLSearchParams(body).toString():undefined;const t0=Date.now();
 const r=http.request({host:'127.0.0.1',port:3000,method,path,agent:false,timeout:12000,headers:{Host:'127.0.0.1:3000',...(sess?{Cookie:sess.cookie}:{}),...(b?{'Content-Type':'application/x-www-form-urlencoded','Content-Length':Buffer.byteLength(b),Origin:'http://127.0.0.1:3000'}:{})}},resp=>{let n=0;resp.on('data',d=>n+=d.length);resp.on('end',()=>res({status:resp.statusCode,ms:Date.now()-t0}));});
 r.on('timeout',()=>{r.destroy();res({status:'timeout',ms:12000});});r.on('error',e=>res({status:'error:'+e.code,ms:Date.now()-t0}));if(b)r.write(b);r.end();});
const bad=[];let n=0;const slow=[];
const note=(role,method,path,input,r)=>{n++;if(r.ms>3000)slow.push([role,method,path,r.ms]);if(typeof r.status!=='number'||r.status>=500)bad.push([role,method,path,r.status,String(input).slice(0,80)]);};
const rnd=a=>a[Math.floor(Math.random()*a.length)];
for(const role of Object.keys(roles))for(const p of list){
 note(role,'GET',p,'-',await send(role,'GET',p));
 note(role,'GET',p+'?range='+encodeURIComponent(rnd(evil))+'&from='+encodeURIComponent(rnd(evil))+'&user='+encodeURIComponent(rnd(evil))+'&before='+encodeURIComponent(rnd(evil)),'q',await send(role,'GET',p+'?range='+encodeURIComponent(rnd(evil))+'&from='+encodeURIComponent(rnd(evil))+'&user='+encodeURIComponent(rnd(evil))+'&before='+encodeURIComponent(rnd(evil))));
 const csrf=roles[role]?.csrf??'x';
 note(role,'POST',p,'empty',await send(role,'POST',p,{csrf}));
 for(let i=0;i<Number(process.env.FUZZ_ROUNDS??6);i++){const f={csrf};for(const k of fields)if(Math.random()<0.5)f[k]=rnd(evil);note(role,'POST',p,JSON.stringify(f).slice(0,60),await send(role,'POST',p,f));}
}
const by={};for(const b of bad){const k=b[0]+' '+b[1]+' '+b[2]+' -> '+b[3];by[k]=(by[k]??0)+1;}
console.log('requests',n,'routes',list.length,'5xx/err',bad.length,'slow',slow.length);console.log(Object.entries(by).sort((a,b)=>b[1]-a[1]).slice(0,40).map(([k,v])=>v+'x '+k).join('\n'));if(slow.length)console.log('slow:',JSON.stringify(slow.slice(0,8)));
await q('DELETE FROM web_sessions WHERE organisation_id=$1',[o]);await db.end();
if(bad.length||slow.length){console.error('FAILED: server errors or slow responses on malformed input');process.exitCode=1;}
