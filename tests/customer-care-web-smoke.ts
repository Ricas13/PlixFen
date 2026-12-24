import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {mkTenant} from './support/tenant.ts';
import {translatePage} from '../apps/web/i18n.ts';
// Problem reports, service notices, refer a friend, installing on a phone and languages, through the real pages. Server on :3000.
await migrate();const base='http://127.0.0.1:3000',R=()=>randomUUID(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
type W={raw:string;csrf:string};
const sess=async(org:string,seller:string,user:string):Promise<W>=>{const raw=randomBytes(32).toString('hex'),csrf=randomBytes(32).toString('hex');await q("INSERT INTO web_sessions(token_hash,csrf_token,organisation_id,seller_id,user_id,expires_at,stepped_up_at) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour',now())",[createHash('sha256').update(raw).digest('hex'),csrf,org,seller,user]);return {raw,csrf};};
const call=(m:string,path:string,w:W|null,fields:Record<string,string>={},h:Record<string,string>={},lang='en')=>fetch(base+path,{method:m,redirect:'manual',headers:{Cookie:'pf_lang='+lang+(w?'; plixfen_session='+w.raw:''),...(m==='POST'?{'Content-Type':'application/x-www-form-urlencoded',Origin:base}:{}),...h},body:m==='POST'?new URLSearchParams({...(w?{csrf:w.csrf}:{}),...fields}):undefined});
const missing=new Map<string,string>();
// Every English page a customer or visitor sees must have a translation for all of its fixed text.
const page=async(path:string,w:W|null,status=200)=>{const r=await call('GET',path,w),t=await r.text();assert.equal(r.status,status,path);translatePage(t,'es',s=>missing.set(s,path));return t;};
const A=await mkTenant(q),B=await mkTenant(q);const staff:string[]=[];
try{
 const cust=await sess(A.org,A.seller,A.cuser),admin=await sess(A.org,A.seller,A.admin),other=await sess(B.org,B.seller,B.admin);
 const su=R();staff.push(su);await q('INSERT INTO users(id,email) VALUES($1,$2)',[su,su+'@fx.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'support')",[A.org,A.seller,su]);const support=await sess(A.org,A.seller,su);
 // ---- first visit
 await page('/',cust);await page('/?guide=plan',cust);await page('/?guide=access',cust);await page('/getting-started',cust);await page('/inbox?guide=notifications',cust);await page('/security?guide=security',cust);
 // ---- problem report, end to end
 const evil='<script>alert(1)</script> Send';
 let r=await call('POST','/help/report',cust,{topic:'playback',message:evil});assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/help?sent=1');
 let t=await page('/help?sent=1',cust);assert.ok(t.includes('&lt;script&gt;alert(1)&lt;/script&gt; Send')&&!t.includes('<script>alert(1)'));assert.ok(/Waiting for a reply/.test(t));
 r=await call('POST','/help/report',cust,{topic:'playback',message:''});assert.equal(r.status,400);assert.ok((await r.text()).includes('up to 2000 characters'));
 assert.equal((await call('POST','/help/report',{...cust,csrf:'x'.repeat(64)},{topic:'playback',message:'x'})).status,403,'a form without the right token is refused');
 assert.ok(!(await (await call('GET','/reports',other)).text()).includes('alert(1)'),'another tenant does not see it');
 assert.equal((await call('GET','/reports',cust)).status,403);
 // support staff can read and answer, but not post notices or set offers
 t=await (await call('GET','/reports',support)).text();assert.ok(t.includes('&lt;script&gt;alert(1)'));const id=/name="report" value="([^"]+)"/.exec(t)![1]!;
 r=await call('POST','/reports/reply',support,{report:id,message:'Please restart the app'});assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/reports?done=saved','says that no email went out, because none is set up here');
 assert.equal((await call('POST','/notices/add',support,{message:'x',server:'',hours:'2'})).status,403);assert.equal((await call('GET','/notices',support)).status,403);assert.equal((await call('POST','/referrals/settings',support,{})).status,403);
 r=await call('POST','/reports/reply',other,{report:id,message:'hello'});assert.ok(r.status>=400);t=await page('/help',cust);assert.ok(t.includes('Please restart the app')&&!t.includes('hello'));
 assert.equal((await call('POST','/reports/close',admin,{report:id})).status,303);await page('/help',cust);assert.equal((await call('POST','/help/reply',cust,{report:id,message:'Again'})).status,303);assert.ok((await (await call('GET','/reports',admin)).text()).includes('Again'));
 // ---- service notice
 assert.equal((await call('POST','/notices/add',admin,{message:'Back by 8pm <b>',server:'',hours:'2'})).status,303);t=await page('/',cust);assert.ok(t.includes('Back by 8pm &lt;b&gt;'));t=await (await call('GET','/notices',admin)).text();
 assert.equal((await call('POST','/notices/end',admin,{id:/name="id" value="([^"]+)"/.exec(t)![1]!})).status,303);assert.ok(!(await page('/',cust)).includes('Back by 8pm'));
 // ---- refer a friend
 await page('/refer',cust);assert.ok(!(await page('/',cust)).includes('href="/refer"'),'no menu entry while the offer is off');
 const offer={enabled:'yes',referrer_days:'7',friend_days:'5',wait_days:'3',monthly_limit:'10'};
 const cold=await sess(A.org,A.seller,A.admin);await q('UPDATE web_sessions SET stepped_up_at=NULL WHERE token_hash=$1',[createHash('sha256').update(cold.raw).digest('hex')]);const ask=await call('POST','/referrals/settings',cold,offer);assert.notEqual(ask.status,303,'giving time away asks for the password again');
 assert.equal((await call('POST','/referrals/settings',admin,offer)).status,303);assert.equal((await call('POST','/storefront/registration',admin,{enabled:'yes',cap:'100'})).status,303);
 t=await page('/refer',cust);assert.ok((await page('/',cust)).includes('href="/refer"'));const link=/value="([^"]*\?ref=[^"]+)"/.exec(t)![1]!,path=link.slice(link.indexOf('/shop/'));
 t=await page(path,null);assert.ok(t.includes('5 free days'));t=await page(path.replace('?','/register?'),null);const ft=/name="ft" value="([^"]+)"/.exec(t)![1]!,ref=/name="ref" value="([^"]+)"/.exec(t)![1]!;
 const email='friend.'+R().slice(0,8)+'@j.test';await new Promise(r=>setTimeout(r,3200));r=await call('POST','/shop/'+A.seller+'/register',null,{name:'Friend',email,password:'correct horse battery staple',ft,website:'',ref});assert.equal(r.status,200);
 staff.push(...(await q('SELECT id FROM users WHERE email=$1',[email])).rows.map(x=>x.id));assert.equal((await q('SELECT state FROM referrals WHERE organisation_id=$1',[A.org])).rows[0]?.state,'waiting','signing up through the link is recorded');
 await page('/refer',cust);assert.ok((await (await call('GET','/referrals',admin)).text()).includes('Friend'));
 // ---- a customer with plans, in each state
 for(const [state,days] of [['expired',-3],['trial',4],['paid',30]] as const){await q("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) VALUES($1,$2,$3,$4,$5,'silo',$6,$7,now()-interval '40 days',now()+make_interval(days=>$8),600,'GBP')",[A.org,A.seller,R(),A.customer,A.version,A.server,state,days]);await page('/',cust);}
 // purchases: paid, refunded, unfinished, renewing by card
 const m=R();await q("INSERT INTO merchant_accounts(organisation_id,seller_id,id,provider,external_account_id,test_mode,status) VALUES($1,$2,$3,'stripe',$4,true,'verified')",[A.org,A.seller,m,'acct_'+A.org.slice(0,8)]);
 for(const [i,st] of ['settled','settled','pending'].entries()){const ck=R(),p=R();await q("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,state,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,'silo','Standard HD',600,'GBP',30,$8,now()+interval '1 hour')",[A.org,A.seller,ck,A.customer,m,A.version,A.server,st]);
  if(st==='settled')await q("INSERT INTO payment_transactions(organisation_id,seller_id,id,merchant_id,checkout_id,external_payment_id,amount_minor,currency,settled_at) VALUES($1,$2,$3,$4,$5,$6,600,'GBP',now())",[A.org,A.seller,p,m,ck,'pi_'+p]);
  if(i===1)await q("INSERT INTO payment_refund_totals(organisation_id,seller_id,payment_id,external_charge_id,refunded_minor) VALUES($1,$2,$3,'ch_x',600)",[A.org,A.seller,p]);
  if(i===0)for(const [k,status] of ['active','past_due'].entries()){const cid=R(),ck2=k?R():ck;if(k)await q("INSERT INTO checkout_intents(organisation_id,seller_id,id,customer_id,merchant_id,version_id,server_id,provider,name,price_minor,currency,duration_days,state,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,'silo','Standard HD',600,'GBP',30,'settled',now())",[A.org,A.seller,ck2,A.customer,m,A.version,A.server]);
   await q("INSERT INTO recurring_contracts(organisation_id,seller_id,id,merchant_id,checkout_id,customer_id,version_id,server_id,provider,external_subscription_id,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'silo',$9,$10)",[A.org,A.seller,cid,m,ck2,A.customer,A.version,A.server,'sub_'+cid,status]).catch(e=>{throw Error('contract '+status+': '+e.message);});await page('/',cust);await q("DELETE FROM recurring_contracts WHERE id=$1",[cid]);}}
 for(const p of ['/inbox','/accounts','/security','/shop/'+A.seller])await page(p,cust);
 for(const p of ['/forgot-password','/reset-password?token=x'])if((await call('GET',p,null)).status===200)await page(p,null); // only offered when this server can send email
 for(const p of ['/login','/verify-email?token=x','/activate?token=x','/unsubscribe?t=x','/shop/paypal-return','/shop/payment-return'])await page(p,null);
 assert.deepEqual([...missing].map(([s,p])=>p.replace(/[0-9a-f-]{36}/g,':id')+' → '+s),[],'customer pages have text with no translation: add it to apps/web/translations.ts');
 // ---- adding the same customer twice explains itself
 assert.equal((await call('POST','/customers',admin,{name:'Twin',email:'twin@c.test'})).status,303);r=await call('POST','/customers',admin,{name:'Twin',email:'Twin@c.test'});assert.equal(r.status,409);assert.ok((await r.text()).includes('already have a customer with that email'));
 // ---- the phone's bottom bar: four main pages for each role
 const bar=async(w:W)=>{const h=await (await call('GET','/',w)).text();const n=/<nav class="tabbar"[\s\S]*?<\/nav>/.exec(h)![0];return [...n.matchAll(/href="([^"]+)"/g)].map(x=>x[1]).slice(0,4);};
 assert.deepEqual(await bar(admin),['/','/plans','/customers','/payments']);assert.deepEqual(await bar(cust),['/','/help','/inbox','/security']);
 // ---- choosing a language
 r=await call('POST','/language',null,{lang:'de'},{Referer:base+'/login'});assert.equal(r.status,303);assert.equal(r.headers.get('location'),'/login');assert.match(r.headers.get('set-cookie')??'',/pf_lang=de;.*HttpOnly/);
 r=await call('POST','/language',null,{lang:'de'},{Referer:'https://evil.test/login'});assert.equal(r.headers.get('location'),'/','never sends anyone to another site');r=await call('POST','/language',null,{lang:'xx'});assert.equal(r.headers.get('set-cookie'),null);
 t=await (await call('GET','/help',cust,{},{},'de')).text();assert.ok(t.includes('<html lang="de">')&&t.includes('Problem melden')&&t.includes('&lt;script&gt;alert(1)&lt;/script&gt; Send'),'the page is in German, the customer’s own words are not touched');
 t=await (await call('GET','/customers',admin,{},{},'de')).text();assert.ok(t.includes('<html lang="en">'),'staff pages stay in English');
 // ---- installing on a phone
 r=await call('GET','/app.webmanifest?shop='+A.seller,null);assert.match(r.headers.get('content-type')??'',/manifest\+json/);const mf:any=await r.json();assert.equal(mf.display,'standalone');for(const i of mf.icons){const g=await call('GET',i.src,null);assert.equal(g.status,200);assert.equal(g.headers.get('content-type'),'image/png');}
 for(const s of ['nope',"'",R(),'../x'])assert.equal((await call('GET','/app.webmanifest?shop='+encodeURIComponent(s),null)).status,200);assert.equal((await call('GET','/icons/..%2fadmin.ts',null)).status>=300,true);
 console.log('Customer care web checks: reports, notices, refer a friend, languages, install');
}finally{for(const x of ['referrals','referral_codes','referral_settings','registration_events','storefront_registration'])await q('DELETE FROM '+x+' WHERE organisation_id=$1',[A.org]).catch(()=>{});await A.cleanup();await B.cleanup();for(const u of staff)await q('DELETE FROM users WHERE id=$1',[u]).catch(()=>{});await pool.end();}
