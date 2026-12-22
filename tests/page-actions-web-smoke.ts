import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();
const base='http://127.0.0.1:3000',R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const sha=(raw:string)=>createHash('sha256').update(raw).digest('hex');
type W={raw:string;csrf:string;th:string};
const mkSession=async(org:string,seller:string,user:string):Promise<W>=>{const raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[sha(raw),csrf,org,seller,user]);return {raw,csrf,th:sha(raw)};};
const raw_=(m:string,path:string,w:W|null,fields:Record<string,string>={},hdr:Record<string,string>={},csrf=true)=>fetch(base+path,{method:m,redirect:'manual',headers:{...(w?{Cookie:'plixfen_session='+w.raw}:{}),...(m==='POST'?{'Content-Type':'application/x-www-form-urlencoded',Origin:base}:{}),...hdr},body:m==='POST'?new URLSearchParams({...(w&&csrf?{csrf:w.csrf}:{}),...fields}):undefined});
import * as bc from '../packages/db/broadcasts.ts';import * as dev from '../packages/db/developer.ts';import {grantAccess} from '../packages/db/manual-access.ts';
// What people actually see and press. Every other web test posts straight to a URL, which is how five pages once shipped with their buttons printed as raw HTML.
const A=await mkTenant(q),sup=R();
type Form={action:string;fields:Record<string,string>};
const forms=(html:string):Form[]=>[...html.matchAll(/<form[^>]*action="([^"]+)"[^>]*>(.*?)<\/form>/gs)].map(m=>({action:m[1]!,fields:Object.fromEntries([...m[2]!.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map(x=>[x[1]!,x[2]!]))}));
const page=async(path:string,w:W)=>{const r=await raw_('GET',path,w);assert.equal(r.status,200,path);const h=await r.text();assert.ok(!/&lt;(form|a class|button|input|span)/.test(h),path+' prints markup as text');return h;};
const press=async(path:string,w:W,action:string,match:(f:Form)=>boolean=()=>true)=>{const f=forms(await page(path,w)).find(x=>x.action===action&&match(x));assert.ok(f,'there is a real button for '+action+' on '+path);const r=await raw_('POST',action,w,f.fields);assert.ok([200,303].includes(r.status),action+' '+r.status);return r;};
try{
 await q('INSERT INTO users(id,email) VALUES($1,$2)',[sup,sup+'@fx.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'support')",[A.org,A.seller,sup]);
 const w=await mkSession(A.org,A.seller,A.admin),c=await mkSession(A.org,A.seller,A.cuser),sw=await mkSession(A.org,A.seller,sup);await q('UPDATE web_sessions SET stepped_up_at=now() WHERE organisation_id=$1',[A.org]);
 // support staff: they can be removed; they are not offered things they may not use
 for(const p of ['/customers','/payments'])assert.ok(!(await page(p,sw)).includes('href="/exports'),'no export button for support on '+p);assert.ok(!(await page('/',sw)).includes('Start the tour'),'the shop tour is not for support staff');
 await press('/customers',w,'/support/remove',f=>f.fields.user===sup);assert.equal((await q('SELECT 1 FROM memberships WHERE user_id=$1',[sup])).rowCount,0);
 // API tokens and webhooks
 const dp=await page('/developers',w);
 if(!dp.includes('Not switched on yet')){await dev.createToken(A.actor,'Bot');await q("INSERT INTO webhook_endpoints(organisation_id,seller_id,id,url,secret_box,created_by,events) VALUES($1,$2,$3,'https://hooks.example.com/x','x',$4,ARRAY['payment.received'])",[A.org,A.seller,R(),A.admin]);
  await press('/developers',w,'/developers/token/revoke');assert.equal((await q('SELECT 1 FROM api_tokens WHERE organisation_id=$1 AND revoked_at IS NULL',[A.org])).rowCount,0);await press('/developers',w,'/developers/webhook/remove');assert.equal((await q('SELECT 1 FROM webhook_endpoints WHERE organisation_id=$1',[A.org])).rowCount,0);}
 // templates and a message being sent
 await q("INSERT INTO seller_smtp(organisation_id,seller_id,host,port,username,credential_box,from_address,from_name,enabled,verified_at) VALUES($1,$2,'smtp.example.com',587,'u','x','a@example.com','Shop',true,now())",[A.org,A.seller]);
 await bc.saveTemplate(A.actor,'Offer',{subject:'Hi & hello',body:'Text'});await bc.startBroadcast(A.actor,{subject:'Fish & chips',body:'Hello {{name}}',segment:'all'});
 const bp=await page('/broadcasts',w);assert.match(bp,/<a class="button secondary" href="\/broadcasts\?template=/);assert.ok(bp.includes('Fish &amp; chips')&&!bp.includes('&amp;amp;'),'text is escaped once');
 await press('/broadcasts',w,'/broadcasts/cancel');assert.equal((await q("SELECT 1 FROM broadcasts WHERE organisation_id=$1 AND state='sending'",[A.org])).rowCount,0);await press('/broadcasts',w,'/templates/delete');assert.equal((await q('SELECT 1 FROM email_templates WHERE organisation_id=$1',[A.org])).rowCount,0);
 // prices are typed as money
 const plan=async(name:string,price:Record<string,string>)=>{const r=await raw_('POST','/plans',w,{name,provider:'silo',currency:'GBP',duration:'30',streams:'2',billing:'one_time',server:A.server,library:A.library,...price});return {status:r.status,minor:(await q('SELECT price_minor::int p FROM plan_versions WHERE organisation_id=$1 AND name=$2',[A.org,name])).rows[0]?.p};};
 assert.match(await page('/plans',w),/name="price_amount"/);
 for(const [i,[typed,minor]] of ([['6.00',600],['6',600],['12,50',1250],['0',0],['1,200.50',120050]] as [string,number][]).entries())assert.deepEqual(await plan('P'+i,{price_amount:typed}),{status:303,minor},typed);
 for(const [i,bad] of ['','-1','6.005','abc','0.20','1e3'].entries())assert.equal((await plan('Bad'+i,{price_amount:bad})).status,400,'refuses '+JSON.stringify(bad));assert.equal((await plan('Old',{price:'600'})).minor,600,'the old whole-pence field still works');
 const promo=(code:string,kind:string,off:string)=>raw_('POST','/promotions/create',w,{code,kind,off,currency:'GBP',scope:'new',max:'5',personal:'1',days:'7'});
 assert.equal((await promo('TWOFIFTY','fixed','2.50')).status,303);assert.equal((await promo('TENPC','percent','10')).status,303);assert.equal((await promo('BADPC','percent','2.5')).status,400);
 assert.deepEqual((await q('SELECT discount_value::int v FROM retail_promotions WHERE organisation_id=$1 ORDER BY v',[A.org])).rows.map(r=>r.v),[10,250]);
 // a refund is typed as money, and starts at what is left to refund
 const pay=R(),mer=R(),chk=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[A.org,A.seller,mer,'acct_'+mer.slice(0,8)]);await q("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,state,expires_at,billing_mode) VALUES($1,$2,$3,$4,$5,$6,$7,'silo','x',1250,'GBP',30,'settled',now(),'one_time')",[A.org,A.seller,chk,A.customer,mer,A.version,A.server]);await q("INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency) VALUES($1,$2,$3,$4,$5,'pi_x',1250,'GBP')",[A.org,A.seller,pay,mer,chk]);
 const pp=await page('/payments',w);if(pp.includes('action="/payments/refund"'))assert.match(pp,/name="refund_amount"[^>]*value="12.50"/);
 // libraries: the page tells the truth, and linking is a choice from a list
 assert.match(await page('/libraries',w),/Movies on London/);await q('DELETE FROM library_mappings WHERE organisation_id=$1',[A.org]);assert.match(await page('/libraries',w),/Not linked to a library/);
 assert.equal((await raw_('POST','/libraries/map',w,{group:A.library,library_on:A.server+'|lib1'})).status,303);assert.match(await page('/libraries',w),/Movies on London/);assert.equal((await raw_('POST','/libraries/map',w,{group:A.library,library_on:A.server+'|nope'})).status,400);
 // a customer who was given access by hand is offered a way to renew it (where payments are switched on)
 await grantAccess(A.actor,{customerId:A.customer,versionId:A.version,serverId:A.server,days:'10',kind:'comp',method:'',amount:'',currency:'GBP',note:'gift'} as any);const home=await page('/',c);assert.match(home,/Active/);
 if((await fetch(base+'/shop/'+A.seller,{headers:{Cookie:'plixfen_session='+c.raw}}).then(r=>r.text())).includes('action="/checkout/test"'))assert.ok(forms(home).some(f=>f.action==='/checkout/extend'),'renew button');
 for(const p of ['/','/getting-started','/inbox','/attention','/growth','/streams','/servers','/plans','/customers','/payments','/expenses','/storefront','/domains','/security','/operations','/promotions','/trials','/resellers','/wholesale','/refund-cases','/reconciliation','/impersonate','/accounts','/audit','/activity','/email','/billing','/exports'])await page(p,w);
 console.log('Every page shows real buttons, and they work');
}finally{
 const soft=async(sql:string,a:unknown[]=[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 for(const tb of ['broadcast_recipients','broadcasts','email_templates','seller_smtp','webhook_endpoints','api_tokens','retail_promotions'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[A.org]);
 await A.cleanup();await soft('DELETE FROM users WHERE id=$1',[sup]);await pool.end();
}
