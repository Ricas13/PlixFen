import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {hashPassword} from '../packages/domain/passwords.ts';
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

 // ================= 3. Customer import: paste, preview, confirm
 const future=(d:number)=>new Date(Date.now()+d*86400000).toISOString().slice(0,10);
 const list=`email,name,expires\nimp1@x.org,Imp One,${future(30)}\nimp2@x.org,<b>Imp</b> Two,\nbad,Bad,${future(5)}\n`;
 page=await (await call('GET','/customers',admin)).text();assert.ok(page.includes('Import customers'));
 r=await call('POST','/import/preview',admin,{data:list,plan});page=await r.text();assert.equal(r.status,200);assert.ok(page.includes('Nothing has been imported yet')&&page.includes('Access until '+future(30))&&page.includes('Not a valid email address'),'preview explains each row');assert.ok(!page.includes('<b>Imp</b>'),'names are escaped');assert.ok(page.includes('Import 2 customers'));
 assert.equal((await q("SELECT count(*)::int AS n FROM customer_accounts WHERE organisation_id=$1 AND email LIKE 'imp%'",[A.org])).rows[0].n,0,'preview imports nothing');
 r=await call('POST','/import/preview',admin,{data:list,plan:''});assert.ok((await r.text()).includes('choose a plan and location'),'a plan is needed for customers with an end date');
 r=await call('POST','/import/confirm',admin,{data:list,plan});page=await r.text();assert.equal(r.status,200);assert.ok(page.includes('Imported 2 customers')&&page.includes('1 with access'),'result summary');
 page=await (await call('GET','/customers',admin)).text();assert.ok(page.includes('imp1@x.org')&&page.includes('Active until'),'imported customers are listed');
 r=await call('POST','/import/confirm',admin,{data:'',plan});assert.equal(r.status,400);assert.ok((await r.text()).includes('Nothing was imported'));
 r=await call('POST','/import/preview',admin,{data:'x'.repeat(100001),plan});assert.ok([200,400].includes(r.status));
 for(const role of [cust]){assert.equal((await call('POST','/import/preview',role,{data:list,plan})).status,403);assert.equal((await call('POST','/import/confirm',role,{data:list,plan})).status,403);}
 assert.equal((await call('POST','/import/confirm',adminB,{data:list,plan})).status,400,'another tenant cannot use this plan');assert.equal((await q("SELECT count(*)::int AS n FROM customer_accounts WHERE organisation_id=$1 AND email LIKE 'imp%'",[B.org])).rows[0].n,0);

 // ================= 4. Terms and privacy, account deletion, admin erasure
 page=await (await call('GET','/storefront',admin)).text();assert.ok(page.includes('Terms and privacy')&&page.includes('name="terms"'),'terms editor on the storefront page');
 r=await call('POST','/storefront/terms',admin,{terms:'http://insecure.test/t',privacy:''});assert.equal(r.status,400,'http links refused');
 r=await call('POST','/storefront/terms',admin,{terms:'https://shop.test/terms',privacy:'https://shop.test/privacy'});assert.equal(r.status,303);assert.equal((await q('SELECT terms_version FROM seller_branding WHERE organisation_id=$1',[A.org])).rows[0].terms_version,1);
 assert.equal((await call('POST','/storefront/terms',cust,{terms:'https://x.test/t',privacy:''})).status,403);
 await q('INSERT INTO storefront_registration(organisation_id,seller_id,enabled,daily_cap) VALUES($1,$2,true,100) ON CONFLICT DO NOTHING',[A.org,A.seller]);
 page=await (await call('GET','/shop/'+A.seller+'/register',null)).text();assert.ok(page.includes('name="accept_terms"')&&page.includes('https://shop.test/terms'),'registration shows the agreement');
 // the customer is asked to agree (never agreed), and can
 page=await (await call('GET','/',cust)).text();assert.ok(page.includes('Please review the')&&page.includes('I agree'),'banner for a customer who has not agreed');
 assert.equal((await call('POST','/terms/accept',cust,{})).status,303);page=await (await call('GET','/',cust)).text();assert.ok(!page.includes('Please review the'),'banner gone after agreeing');assert.equal((await call('POST','/terms/accept',admin,{})).status,403,'staff do not accept customer terms');
 // account deletion: needs the word DELETE and the password
 const pw='correct horse battery staple';await q('UPDATE users SET password_hash=$2 WHERE id=$1',[A.cuser,await hashPassword(pw)]);
 page=await (await call('GET','/security',cust)).text();assert.ok(page.includes('Delete my account')&&page.includes('name="confirm_text"'),'deletion card on the security page');
 r=await call('POST','/account/delete',cust,{confirm_password:pw,confirm_text:'nope'});assert.equal(r.status,400);r=await call('POST','/account/delete',cust,{confirm_password:'wrong wrong wrong wrong',confirm_text:'DELETE'});assert.equal(r.status,400);assert.ok((await r.text()).includes('did not match'));
 assert.ok((await q('SELECT 1 FROM customer_user_links WHERE user_id=$1',[A.cuser])).rowCount,'nothing deleted yet');
 assert.equal((await call('POST','/account/delete',admin,{confirm_password:pw,confirm_text:'DELETE'})).status,403,'staff cannot use the customer delete');
 await q('DELETE FROM rate_limits WHERE key=$1',['stepup:'+A.cuser]);
 r=await call('POST','/account/delete',cust,{confirm_password:pw,confirm_text:'delete'});assert.equal(r.status,200);assert.ok((await r.text()).includes('Your account was deleted'));
 assert.equal((await q('SELECT count(*)::int AS n FROM customer_user_links WHERE user_id=$1',[A.cuser])).rows[0].n,0);assert.match((await q('SELECT email FROM users WHERE id=$1',[A.cuser])).rows[0].email,/@deleted\.invalid$/);
 assert.equal((await call('GET','/',cust)).status,303,'the old session no longer works');
 // admin erases an imported customer (asks for the password first)
 const ghost=await A.extraCustomer('ghost@x.test','Ghost');await stepUp(admin);
 r=await call('POST','/customers/erase',admin,{customer:ghost});assert.equal(r.status,303);assert.match((await q('SELECT email FROM customer_accounts WHERE id=$1',[ghost])).rows[0].email,/@deleted\.invalid$/);
 await q('UPDATE web_sessions SET stepped_up_at=NULL WHERE token_hash=$1',[admin.th]);const ghost2=await A.extraCustomer('ghost2@x.test','Ghost2');r=await call('POST','/customers/erase',admin,{customer:ghost2});assert.equal(r.status,200,'erasure needs confirmation');assert.equal((await q('SELECT email FROM customer_accounts WHERE id=$1',[ghost2])).rows[0].email,'ghost2@x.test');
 assert.equal((await call('POST','/customers/erase',adminB,{customer:ghost2})).status,303,'another tenant: customer_not_found, nothing changes');assert.equal((await q('SELECT email FROM customer_accounts WHERE id=$1',[ghost2])).rows[0].email,'ghost2@x.test');
 console.log('Workflow web checks passed: manual access, chargebacks, customer import, terms, account deletion');
}finally{
 const soft=async(sql:string,a:unknown[])=>{try{await q(sql,a);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
 for(const t of [A,B]){await soft('DELETE FROM web_sessions WHERE organisation_id=$1',[t.org]);for(const tb of ['terms_acceptances','storefront_registration','seller_branding','registration_events'])await soft('DELETE FROM '+tb+' WHERE organisation_id=$1',[t.org]);await t.cleanup();}
 await pool.end();
}
