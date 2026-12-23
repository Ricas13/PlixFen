// After the route fuzzer has stored hostile text, fetch every page as every role and report any place that echoes it back unescaped.
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import pg from 'pg';
const db=new pg.Pool({max:1}),q=(s,a=[])=>db.query(s,a),R=()=>randomUUID();
const src=readFileSync('apps/web/admin.ts','utf8');
const paths=[...new Set([...src.matchAll(/path===\x27(\/[a-z0-9_\/\-.]*)\x27/g)].map(m=>m[1]))].filter(p=>!/^\/(logout|health|ready|metrics|styles\.css|ui\.js|theme\.js|internal.*)$/.test(p));
// A fresh admin in the workspace that holds the fuzz data (organisation named "Fuzz").
const org=(await q("SELECT id FROM organisations WHERE name='Fuzz' ORDER BY id LIMIT 1")).rows[0];
const sellers=(await q("SELECT id,kind FROM sellers WHERE organisation_id=$1",[org.id])).rows;
const mk=async(seller,role)=>{const u=R(),raw=randomBytes(32).toString('hex');await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@x.test']);await q('INSERT INTO memberships VALUES($1,$2,$3,$4)',[org.id,seller,u,role]);await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[createHash('sha256').update(raw).digest('hex'),randomBytes(32).toString('hex'),org.id,seller,u]);return 'plixfen_session='+raw;};
const adm=await mk(sellers.find(s=>s.kind==='admin').id,'admin');
const get=(p,cookie)=>new Promise(res=>{const r=http.request({host:'127.0.0.1',port:3000,path:p,agent:false,headers:{Host:'127.0.0.1:3000',Cookie:cookie}},resp=>{let b='';resp.on('data',d=>b+=d);resp.on('end',()=>res({status:resp.statusCode,body:b}));});r.on('error',()=>res({status:0,body:''}));r.end();});
const marks=['<script>alert(1)</script>','‮','"><img src=x','onerror=alert'];
let pages=0;const hits=[];
for(const p of paths){const r=await get(p,adm);pages++;for(const m of marks.slice(0,1))if(r.body.includes(m))hits.push(p+' contains raw '+m);const t=r.body.replace(/<script src="[^"]*"( defer)?><\/script>/g,'');if(/<script[^>]*>[^<]/.test(t))hits.push(p+' has an inline script');}
// The same for a customer reading the translated pages: translation rewrites finished HTML, so it must not undo any escaping.
const cust=await mk(sellers.find(s=>s.kind==='admin').id,'customer');
// Give that customer an account holding the same hostile text as its name, a report and a notice.
{const u=(await q("SELECT user_id,seller_id FROM memberships WHERE organisation_id=$1 AND role='customer' AND user_id IN (SELECT user_id FROM web_sessions WHERE token_hash=$2)",[org.id,createHash('sha256').update(cust.split('=')[1]).digest('hex')])).rows[0],c=R(),rep=R(),bad=marks[0]+' '+marks[2]+' onerror=alert(1)>';
 await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org.id,u.seller_id,c,c+'@x.test',bad]);await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org.id,u.seller_id,c,u.user_id]);
 await q("INSERT INTO problem_reports(organisation_id,seller_id,id,customer_id,topic) VALUES($1,$2,$3,$4,'other')",[org.id,u.seller_id,rep,c]);await q("INSERT INTO problem_messages(organisation_id,seller_id,id,report_id,user_id,author,message) VALUES($1,$2,$3,$4,$5,'customer',$6)",[org.id,u.seller_id,R(),rep,u.user_id,bad]);await q('INSERT INTO service_notices(organisation_id,seller_id,id,message) VALUES($1,$2,$3,$4)',[org.id,u.seller_id,R(),bad]);
 const seen=(await get('/help',cust)).body;if(!seen.includes('&lt;script&gt;alert(1)'))hits.push('the hostile text is not on the page, so this check proves nothing');}
for(const lang of ['es','pt','fr','de'])for(const p of ['/','/help','/refer','/inbox','/accounts','/security','/getting-started',...sellers.map(s=>'/shop/'+s.id)]){const r=await get(p,cust+'; pf_lang='+lang);pages++;if(r.status!==200)hits.push(p+' ('+lang+') answered '+r.status);if(r.body.includes(marks[0])||/<script[^>]*>[^<]/.test(r.body)||/<img[^>]+onerror/i.test(r.body))hits.push(p+' ('+lang+') contains raw markup');if(!r.body.includes('<html lang="'+lang+'">'))hits.push(p+' is not in '+lang);}
console.log('pages',pages,'unescaped',hits.length);for(const h of hits)console.log(' ',h);
await db.end();
