// Real-browser test of the guided onboarding: checklist, highlighted coachmarks, derived progress, skip step / skip guide, restart,
// persistence across sessions, mobile layout and the customer tour. Server on :3000 with the bootstrap admin.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(process.env.PLAYWRIGHT_REQUIRE_FROM??'/usr/lib/node_modules/')('playwright');
const base='http://127.0.0.1:3000';const browser=await chromium.launch();const problems=[];
const open=async(opts={viewport:{width:1280,height:800}})=>{const ctx=await browser.newContext(opts);const page=await ctx.newPage();page.on('console',m=>{if(m.type()==='error'&&!/status of (401|403|404)|ERR_NAME_NOT_RESOLVED|ERR_INTERNET_DISCONNECTED|ERR_TUNNEL_CONNECTION_FAILED|ERR_PROXY_CONNECTION_FAILED/.test(m.text()))problems.push(m.text());});page.on('pageerror',e=>{if(!/ViewTransition/.test(e.message))problems.push(e.message);});return {ctx,page};};
const signIn=async(page,email,password)=>{await page.goto(base+'/login');await page.fill('input[name=email]',email);await page.fill('input[name=password]',password);await Promise.all([page.waitForURL(base+'/'),page.click('button')]);};
// The overview card is deliberately compact (next step only); the full list lives on /getting-started.
const steps=async page=>{const r=await page.context().newPage();await r.goto(base+'/getting-started');const out=await r.$$eval('.guide-step',x=>x.map(e=>({text:e.querySelector('strong').innerText.trim(),cls:e.className})));await r.close();return out;};
// ---- Administrator tour
const {ctx:actx,page:ap}=await open();await signIn(ap,'admin@example.test','test-password-very-long');
await ap.goto(base+'/getting-started');await ap.locator('form[action="/onboarding/restart"] button').click();await ap.waitForURL(base+'/getting-started');
await ap.goto(base+'/');assert.ok(await ap.locator('.guide').isVisible(),'guide card on the overview');
let st=await steps(ap);const firstOpen=st.find(x=>x.cls.includes('open'));assert.ok(firstOpen,'there is at least one open step on a restarted guide');assert.ok(firstOpen.cls.includes('current'),'first open step is current');
// Show me → coachmark for that step on its own page; the spotlight surrounds a real element when the target is not the whole page.
const showHref=await ap.locator('.guide-step.current a:has-text("Show me")').getAttribute('href');await ap.locator('.guide-step.current a:has-text("Show me")').click();await ap.waitForURL(new RegExp(showHref.replace(/[?]/g,'\\?')));
await ap.waitForSelector('.coach');assert.equal((await ap.locator('.coach h3').innerText()).trim(),firstOpen.text.replace(/\s*Optional$/,'').trim());await ap.waitForTimeout(1000);
if(await ap.locator('.coach-spot').count()){const sel=await ap.locator('.coach').getAttribute('data-target');
 // The spotlight follows a smooth scroll, so wait (up to 6 s) for it to settle around the target rather than sampling once.
 const surrounds=async()=>{const spot=await ap.locator('.coach-spot').boundingBox();const target=await ap.evaluate(sel=>{for(const x of sel.split(/,(?![^\[]*\])/)){const e=document.querySelector('main '+x.trim())||document.querySelector(x.trim());if(e){const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};}}return null;},sel);return Boolean(target&&spot&&spot.x<=target.x+2&&spot.x+spot.width>=target.x+target.w-2&&spot.y<=target.y+2&&spot.y+spot.height>=target.y+target.h-2);};
 let ok=false;for(let i=0;i<30&&!ok;i++){ok=await surrounds();if(!ok)await ap.waitForTimeout(200);}assert.ok(ok,'spotlight surrounds the target element');}
await ap.screenshot({path:(process.env.SHOT_DIR??'/tmp')+'/onboarding-coach.png'});
// Doing a step ticks it off by itself (when the library step is still open we really do it).
await ap.goto(base+'/');st=await steps(ap);
if(st.find(x=>/library group/i.test(x.text)&&x.cls.includes('open'))){await ap.goto(base+'/libraries');await ap.fill('form[action="/libraries"] input[name=name]','Guide-'+Date.now());await ap.locator('form[action="/libraries"] button').click();await ap.waitForURL(base+'/libraries');await ap.goto(base+'/');st=await steps(ap);assert.ok(st.find(x=>/library group/i.test(x.text)).cls.includes('done'),'library step completes from real data');}
// Skip one step from the card; it persists.
const skipTarget=st.find(s=>s.cls.includes('open'));
await ap.locator('.guide-step.open',{hasText:skipTarget.text}).locator('button:has-text("Skip")').first().click();await ap.waitForURL(base+'/');
st=await steps(ap);assert.ok(st.find(s=>s.text===skipTarget.text).cls.includes('skipped'),'skipped step is marked');await ap.reload();st=await steps(ap);assert.ok(st.find(s=>s.text===skipTarget.text).cls.includes('skipped'),'skip persists');
// Skip step from a coachmark continues to the next highlighted step.
const next=await ap.locator('.guide-step.current a:has-text("Show me")').getAttribute('href');await ap.goto(base+next);await ap.waitForSelector('.coach');const t1=await ap.locator('.coach h3').innerText();
await ap.locator('.coach button:has-text("Skip this step")').click();await ap.waitForSelector('.coach');assert.notEqual(await ap.locator('.coach h3').innerText(),t1,'moved on to the next step');
// Close just removes the tip.
await ap.locator('.coach-close').click();await ap.waitForTimeout(300);assert.equal(await ap.locator('.coach').count(),0);
// Skip the whole guide: gone from the overview, remembered in a fresh browser session.
await ap.goto(base+'/');await ap.locator('.guide-foot button').click();await ap.waitForURL(base+'/');assert.equal(await ap.locator('.guide').count(),0);assert.ok(await ap.locator('.guide-mini a').isVisible());
const {ctx:a2,page:ap2}=await open();await signIn(ap2,'admin@example.test','test-password-very-long');assert.equal(await ap2.locator('.guide').count(),0,'dismissal persists across sessions');await a2.close();
// Restart brings it back from the beginning.
await ap.goto(base+'/getting-started');await ap.locator('form[action="/onboarding/restart"] button').click();await ap.waitForURL(base+'/getting-started');await ap.goto(base+'/');assert.ok(await ap.locator('.guide').isVisible());st=await steps(ap);assert.equal(st.filter(s=>s.cls.includes('skipped')).length,0,'skips cleared on restart');
// Unknown or foreign guide ids render no coachmark; invalid steps are refused.
await ap.goto(base+'/servers?guide=nonsense');assert.equal(await ap.locator('.coach').count(),0);await ap.goto(base+'/plans?guide=server');assert.equal(await ap.locator('.coach').count(),0,'coachmark only on its own page');
await actx.close();
// ---- Mobile: coachmark sits above the tab bar inside the viewport
{const {ctx,page}=await open({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});await signIn(page,'admin@example.test','test-password-very-long');
 await page.goto(base+'/servers?guide=server');await page.waitForSelector('.coach');await page.waitForTimeout(1000);
 const c=await page.locator('.coach').boundingBox(),tab=await page.locator('.tabbar').boundingBox();assert.ok(c.y>=0&&c.y+c.height<=tab.y+2,'coach above the tab bar');assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.screenshot({path:(process.env.SHOT_DIR??'/tmp')+'/onboarding-mobile.png'});await ctx.close();}
// ---- Customer tour (registration enabled by the administrator)
{const {ctx,page}=await open();await signIn(page,'admin@example.test','test-password-very-long');await page.goto(base+'/storefront');
 const seller=(await page.locator('a[href^="/shop/"]').first().getAttribute('href')).split('/')[2];
 const sw=page.locator('input.switch[name=enabled]');if(!await sw.isChecked()){await sw.check();await page.locator('form[action="/storefront/registration"] button').click();await page.waitForURL(base+'/storefront');}
 const {ctx:vctx,page:v}=await open();const email='guide-'+Date.now()+'@example.test',pw='visitor-password-1234';
 await v.goto(base+'/shop/'+seller+'/register');await v.waitForTimeout(3500);await v.fill('input[name=name]','Guide Visitor');await v.fill('input[name=email]',email);await v.fill('input[name=password]',pw);await v.click('button.button');await v.waitForLoadState();
 await signIn(v,email,pw);assert.ok(await v.locator('.guide').isVisible(),'customers get a guide too');const cs=await steps(v);assert.match(cs[0].text,/Choose a plan/);
 // A brand-new customer is welcomed first: the dim layer blocks the page until they start the tour or say not now.
 assert.ok(await v.locator('.coach-welcome').isVisible(),'new customers get the welcome balloon');await v.locator('.coach-welcome .coach-next').click();await v.waitForURL(new RegExp('/shop/'+seller+'\\?guide=plan'));await v.waitForSelector('.coach');assert.match(await v.locator('.coach h3').innerText(),/Choose a plan/);
 await v.goto(base+'/getting-started');await v.locator('.guide-step',{hasText:'Check your access'}).locator('button:has-text("Mark done")').click();await v.waitForLoadState('load');await v.waitForTimeout(300);assert.ok((await steps(v)).find(s=>/Check your access/.test(s.text)).cls.includes('done'),'manual steps can be marked done');
 assert.equal((await v.goto(base+'/servers')).status(),403);await vctx.close();await ctx.close();}
assert.deepEqual(problems,[],'console errors: '+problems.join('\n'));
console.log('Guided onboarding verified in browser');await browser.close();
