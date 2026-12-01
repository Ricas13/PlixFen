// Real-browser test: search box (and the / shortcut), needs-attention page, expenses form and the step-up password prompt. Server on :3000 with bootstrap admin.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(process.env.PLAYWRIGHT_REQUIRE_FROM??'/usr/lib/node_modules/')('playwright');
const base='http://127.0.0.1:3000',pw='test-password-very-long';const browser=await chromium.launch();const problems=[];
const open=async o=>{const ctx=await browser.newContext(o);const page=await ctx.newPage();page.on('console',m=>{if(['error','warning'].includes(m.type())&&!/ERR_TUNNEL_CONNECTION_FAILED|status of 401|ViewTran/.test(m.text()))problems.push(m.type()+': '+m.text());});page.on('pageerror',e=>{if(!/ViewTran|Transition was aborted/.test(String(e)))problems.push('pageerror: '+e);});return {ctx,page};};
const login=async page=>{await page.goto(base+'/login');await page.fill('input[name=email]','admin@example.test');await page.fill('input[name=password]',pw);await Promise.all([page.waitForURL(base+'/'),page.click('button')]);};
const note='Browser test '+Date.now();
{const {ctx,page}=await open({viewport:{width:1280,height:800}});await login(page);
 // "/" jumps to the search box; searching a page name finds the page.
 await page.keyboard.press('/');assert.equal(await page.evaluate(()=>document.activeElement?.getAttribute('name')),'q','/ focuses search');
 await page.keyboard.type('expens');await Promise.all([page.waitForURL(/\/search\?q=expens/),page.keyboard.press('Enter')]);assert.ok(await page.locator('a.item',{hasText:'Expenses'}).count()>0,'page result found');
 await page.goto(base+'/attention');assert.equal(await page.locator('h1').innerText(),'Needs attention');
 // Expenses: add one, see it, then void it - voiding asks for the password first.
 await page.goto(base+'/expenses');assert.equal(await page.locator('h1').innerText(),'Expenses');
 await page.fill('input[name=amount]','12.34');await page.fill('input[name=description]',note);await Promise.all([page.waitForURL(/msg=added/),page.click('form[action="/expenses/add"] button')]);
 assert.ok((await page.locator('.item',{hasText:note}).count())===1,'expense listed');
 const item=page.locator('.item',{hasText:note});await item.locator('summary').click();await Promise.all([page.waitForSelector('input[name=confirm_password]'),item.locator('button',{hasText:'Yes, void it'}).click()]);
 assert.ok(await page.locator('h1',{hasText:'Confirm it is you'}).count()===1,'password prompt shown');
 await page.fill('input[name=confirm_password]','not the password');await page.click('button:has-text("Confirm and continue")');await page.waitForSelector('[role=alert]');assert.ok((await page.locator('[role=alert]').innerText()).includes('did not match'));
 await page.fill('input[name=confirm_password]',pw);await Promise.all([page.waitForURL(/msg=voided/),page.click('button:has-text("Confirm and continue")')]);
 assert.ok((await page.locator('.item.voided',{hasText:note}).count())===1,'expense voided after confirmation');
 await ctx.close();}
// Layout sanity (regressions found in a visual review): short pages start at the top, list rows are not boxed cards, no stray chart tooltip, full menu fits.
{const {ctx,page}=await open({viewport:{width:1360,height:860}});await login(page);
 await page.goto(base+'/attention');await page.waitForTimeout(700);assert.ok(await page.evaluate(()=>document.querySelector('.top').getBoundingClientRect().top<8),'short page is not vertically centred');
 await page.goto(base+'/servers');await page.waitForTimeout(700);const row=await page.evaluate(()=>{const i=document.querySelector('.list .item');if(!i)return null;const c=getComputedStyle(i);return {shadow:c.boxShadow,side:c.borderLeftWidth};});if(row)assert.deepEqual(row,{shadow:'none',side:'0px'},'list rows are plain divided rows');
 await page.goto(base+'/growth');await page.waitForTimeout(700);assert.equal(await page.evaluate(()=>[...document.querySelectorAll('.gv-tip')].filter(t=>t.getBoundingClientRect().width>0).length),0,'no stray chart tooltip');
 await page.goto(base+'/security');await page.waitForTimeout(700);assert.ok(await page.evaluate(()=>{const w=[...document.querySelectorAll('.main .card')].map(c=>Math.round(c.getBoundingClientRect().width));return w.length>1&&Math.max(...w)-Math.min(...w)<=2;}),'stacked cards have the same width');
 await page.goto(base+'/');await page.waitForTimeout(700);assert.ok(await page.evaluate(()=>{const n=document.querySelector('.nav');return n.scrollHeight<=n.clientHeight+1;}),'every menu item fits without scrolling');
 await ctx.close();}
// Glass background and coloured icon badges.
{const {ctx,page}=await open({viewport:{width:1360,height:860}});await login(page);await page.goto(base+'/plans');await page.waitForTimeout(500);
 const info=await page.evaluate(()=>{const o=document.querySelector('.orbs'),i=[...document.querySelectorAll('.orbs i')];return {orbs:i.length,pe:getComputedStyle(o).pointerEvents,anim:getComputedStyle(i[0]).animationName,badge:Boolean(document.querySelector('.main>h1 .ico svg')),navBadges:document.querySelectorAll('.nav a .ico').length,h1:document.querySelector('h1').innerText.trim()};});
 assert.ok(info.orbs>=3,'orbs present');assert.equal(info.pe,'none','orbs never block clicks');assert.notEqual(info.anim,'none','orbs drift on laptops');assert.ok(info.badge,'page title has a coloured icon');assert.ok(info.navBadges>=10,'menu items have coloured icons');assert.equal(info.h1,'Subscription plans','title text is unchanged');
 const colours=await page.evaluate(()=>new Set([...document.querySelectorAll('.nav a .ico')].map(e=>getComputedStyle(e).backgroundImage)).size);assert.ok(colours>=6,'sections use different colours');await ctx.close();}
{const {ctx,page}=await open({viewport:{width:390,height:844},isMobile:true,hasTouch:true});await login(page);await page.waitForTimeout(400);
 assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.orbs i')).animationName),'none','orbs are static on phones');await ctx.close();}
{const {ctx,page}=await open({viewport:{width:1360,height:860},reducedMotion:'reduce'});await login(page);await page.waitForTimeout(400);
 assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.orbs i')).animationName),'none','orbs are still with reduced motion');await ctx.close();}
// Text scales with the user's text-size setting (sizes are in rem): raising the root size by 25% grows body text and labels by 25% (titles are fluid, so they grow too).
{const {ctx,page}=await open({viewport:{width:1360,height:860}});await login(page);await page.goto(base+'/plans');await page.waitForTimeout(500);
 const sizes=()=>page.evaluate(()=>({h1:parseFloat(getComputedStyle(document.querySelector('.main>h1')).fontSize),body:parseFloat(getComputedStyle(document.body).fontSize),label:parseFloat(getComputedStyle(document.querySelector('label')).fontSize)}));
 const a=await sizes();assert.equal(a.body,15,'body text is 15px at the default setting');await page.evaluate(()=>{document.documentElement.style.fontSize='125%';});const b=await sizes();
 for(const k of ['body','label'])assert.ok(Math.abs(b[k]/a[k]-1.25)<0.02,k+' follows the text-size setting');assert.ok(b.h1>a.h1*1.05,'titles grow with the text-size setting too');await ctx.close();}
// Mobile: the search box sits under the title bar, nothing overflows sideways.
{const {ctx,page}=await open({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});await login(page);
 for(const p of ['/','/expenses','/attention','/search?q=test']){await page.goto(base+p);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no horizontal overflow on '+p);}
 await page.goto(base+'/expenses');assert.equal(await page.locator('.searchbox input').isVisible(),true,'search visible on mobile');
 const alpha=c=>{const m=/\/\s*([\d.]+)\)/.exec(c)||/rgba\([^)]*,\s*([\d.]+)\)/.exec(c);return m?Number(m[1]):1;};
 await page.goto(base+'/');await page.waitForTimeout(700);await page.locator('.tabbar summary').tap();await page.waitForTimeout(900);
 assert.ok(alpha(await page.evaluate(()=>getComputedStyle(document.querySelector('.sheet-panel')).backgroundColor))>=0.9,'More menu is opaque enough to read');await page.keyboard.press('Escape');
 assert.ok(alpha(await page.evaluate(()=>getComputedStyle(document.querySelector('.top')).backgroundColor))>=0.85,'header is opaque enough that scrolled content does not ghost through');
 await page.goto(base+'/customers');await page.waitForTimeout(700);const lab=await page.evaluate(()=>{const l=document.querySelector('.list .item .label');return l?l.getBoundingClientRect().height<28:true;});assert.ok(lab,'row status stays on one line on phones');
 await page.goto(base+'/growth');await page.waitForTimeout(600);await page.evaluate(()=>scrollTo(0,520));await page.waitForTimeout(500);assert.equal(await page.evaluate(()=>{const t=document.querySelector('.top-title');return !t||getComputedStyle(t).display==='none';}),true,'collapsed title does not overlap the search box on phones');
 await page.screenshot({path:(process.env.SHOT_DIR??'/tmp')+'/expenses-mobile.png',fullPage:true});await ctx.close();}
await browser.close();assert.deepEqual(problems,[],'no console problems');console.log('Fusion browser checks passed');
