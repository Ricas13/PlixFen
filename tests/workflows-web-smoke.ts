import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {mkTenant} from './support/tenant.ts';
// Workflow gaps over HTTP with real sessions: manual / free access, chargebacks, customer import, terms and account deletion. Server on :3000.
await migrate();
const base='http://127.0.0.1:3000',q=(s:string,a:unknown[]=[])=>pool.query(s,a);
type W={cookie:string;csrf:string;th:string};
const session=async(org:string,seller:string,user:string):Promise<W>=>{const raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex'),th=createHash('sha256').update(raw).digest('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[th,csrf,org,seller,user]);return {cookie:'plixfen_session='+raw,csrf,th};};
const call=(m:string,path:string,who:W|null,fields:Record<string,string>={})=>fetch(base+path,{method:m,redirect:'manual',headers:{...(who?{Cookie:who.cookie}:{}),...(m==='POST'?{'Content-Type':'application/x-www-form-urlencoded',Origin:base}:{})},body:m==='POST'?new URLSearchParams({...(who?{csrf:who.csrf}:{}),...fields}):undefined});
const stepUp=(w:W)=>q('UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash=$1',[w.th]);
const A=await mkTenant(q),B=await mkTenant(q);
try{
 const admin=await session(A.org,A.seller,A.admin),cust=await session(A.org,A.seller,A.cuser),adminB=await session(B.org,B.seller,B.admin);
 await stepUp(admin);await stepUp(adminB);
 // ================= 1. Manual and free access
 let page=await (await call('GET','/customers',admin)).text();assert.ok(page.includes('Give access or record a payment')&&page.includes('No plan yet'),'form and status shown');assert.ok(page.includes('Standard HD · London'));
 const plan=A.version+'|'+A.server;
 let r=await call('POST','/grants/add',admin,{customer:A.customer,plan,days:'30',kind:'payment',method:'cash',amount:'12.50',currency:'GBP',note:'<script>alert(1)</script>'});assert.equal(r.status,303);assert.match(r.headers.get('location')!,/msg=granted/);
 page=await (await call('GET','/customers?msg=granted',admin)).text();assert.ok(page.includes('Active until'),'customer now shows an end date');assert.ok(page.includes('Done. The customer now has access'),'confirmation banner');assert.ok(!page.includes('<script>alert(1)</script>'),'note is escaped');assert.ok(page.includes('Manual payment · Cash'));
 for(const [fields,msg] of [[{days:'0'},'invalid_days'],[{days:'99999'},'invalid_days'],[{kind:'payment',method:'cash',amount:'abc',currency:'GBP'},'invalid_amount'],[{kind:'nope'},'invalid_form'],[{customer:B.customer},'customer_not_found'],[{plan:B.version+'|'+B.server},'plan_not_available']] as const){
  r=await call('POST','/grants/add',admin,{customer:A.customer,plan,days:'5',kind:'comp',method:'cash',amount:'',currency:'GBP',note:'',...(fields as Record<string,string>)});assert.equal(r.status,303,JSON.stringify(fields));assert.match(r.headers.get('location')!,new RegExp('msg='+msg),JSON.stringify(fields));}
 assert.equal((await call('POST','/grants/add',admin,{customer:A.customer,plan:'not-a-plan',days:'5',kind:'comp'})).status,303,'malformed plan value is handled');
 assert.equal((await call('POST','/grants/add',cust,{customer:A.customer,plan,days:'5',kind:'comp'})).status,403,'customers cannot grant');
 assert.equal((await call('POST','/grants/add',adminB,{customer:A.customer,plan,days:'5',kind:'comp'})).status,303);assert.equal((await q('SELECT count(*)::int AS n FROM manual_grants WHERE organisation_id=$1',[A.org])).rows[0].n,1,'another tenant could not add to this customer');
 // void asks for the password first, then runs
 const gid=(await q('SELECT id FROM manual_grants WHERE organisation_id=$1',[A.org])).rows[0].id;await q('UPDATE web_sessions SET stepped_up_at=NULL WHERE token_hash=$1',[admin.th]);
 r=await call('POST','/grants/void',admin,{id:gid});assert.equal(r.status,200,'void needs confirmation');assert.ok((await r.text()).includes('confirm_password'));assert.equal((await q('SELECT voided_at FROM manual_grants WHERE id=$1',[gid])).rows[0].voided_at,null);
 await stepUp(admin);r=await call('POST','/grants/void',admin,{id:gid});assert.equal(r.status,303);assert.ok((await q('SELECT voided_at FROM manual_grants WHERE id=$1',[gid])).rows[0].voided_at);

 // ================= 2. Chargebacks: the Payments page, the setting, exports
 page=await (await call('GET','/payments',admin)).text();assert.ok(page.includes('Chargebacks')&&page.includes('No disputes'),'chargebacks section shown');assert.ok(page.includes('checked'),'pausing access is on by default');
 r=await call('POST','/disputes/settings',admin,{suspend:'no'});assert.equal(r.status,303);assert.equal((await q('SELECT suspend_on_open FROM dispute_settings WHERE organisation_id=$1',[A.org])).rows[0].suspend_on_open,false);
 r=await call('POST','/disputes/settings',admin,{suspend:'no',suspend2:'x'});r=await call('POST','/disputes/settings',admin,{suspend:'yes'});assert.equal((await q('SELECT suspend_on_open FROM dispute_settings WHERE organisation_id=$1',[A.org])).rows[0].suspend_on_open,true);
 assert.equal((await call('POST','/disputes/settings',cust,{suspend:'no'})).status,403,'customers cannot change it');
 assert.equal((await call('GET','/exports/disputes',admin)).status,200);assert.equal((await call('GET','/exports/manual_access',admin)).status,200);assert.equal((await call('GET','/exports/manual_access',cust)).status,403);
 const csv=await (await call('GET','/exports/manual_access?bom=0',admin)).text();assert.ok(csv.split('\r\n')[0]!.includes('customer_email')&&csv.includes('cash'),'manual access export has the cash entry');
 console.log('Workflow web checks passed: manual access, chargebacks');
}finally{
 const soft=async(sql:string,a:unknown[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 for(const t of [A,B]){await soft('DELETE FROM web_sessions WHERE organisation_id=$1',[t.org]);await t.cleanup();}
 await pool.end();
}
