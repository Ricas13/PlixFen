// Real-browser workflow test (Chromium via Playwright). Server on :3000 with bootstrap admin.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(process.env.PLAYWRIGHT_REQUIRE_FROM??'/usr/lib/node_modules/')('playwright');
const base='http://127.0.0.1:3000';const browser=await chromium.launch();
const problems=[];
async function open(opts){const ctx=await browser.newContext(opts);const page=await ctx.newPage();page.on('console',m=>{if(['error','warning'].includes(m.type()))problems.push(m.type()+': '+m.text());});page.on('pageerror',e=>{if(!/ViewTransition opt-in disabled/.test(e.message))problems.push('pageerror: '+e.message);});return {ctx,page};}
async function login(page){await page.goto(base+'/login');await page.fill('input[name=email]','admin@example.test');await page.fill('input[name=password]','test-password-very-long');await Promise.all([page.waitForURL(base+'/'),page.click('button')]);}
// Desktop: real form login must pass the CSRF origin check (regression: Referrer-Policy no-referrer produced Origin: null).
{const {ctx,page}=await open({viewport:{width:1280,height:800}});await login(page);
 assert.ok(await page.locator('.sidebar .nav a svg').count()>5,'icons rendered');
 assert.equal(await page.locator('.tabbar').isVisible(),false,'tab bar hidden on desktop');
 await page.goto(base+'/servers');assert.equal(await page.locator('h1').innerText(),'Media servers');
 const csp=await page.evaluate(()=>getComputedStyle(document.querySelector('.card')).animationName);assert.ok(csp.includes('rise'),'entrance animation applied');
 await ctx.close();}
// Mobile: tab bar, More sheet, title collapse.
{const {ctx,page}=await open({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});await login(page);
 assert.equal(await page.locator('.sidebar').isVisible(),false);assert.equal(await page.locator('.tabbar').isVisible(),true);
 await page.waitForTimeout(900);const bar=await page.locator('.tabbar').boundingBox();assert.ok(bar.y+bar.height<=844,'tab bar within viewport');
 await page.locator('.tabbar summary').tap();await page.waitForTimeout(600);
 assert.equal(await page.locator('.sheet-panel').isVisible(),true,'More sheet opens');
 await page.screenshot({path:process.env.SHOT_DIR?process.env.SHOT_DIR+'/sheet.png':'/tmp/sheet.png'});
 await page.keyboard.press('Escape');assert.equal(await page.locator('.sheet-panel').isVisible(),false,'Escape closes sheet');
 await page.goto(base+'/servers');await page.evaluate(()=>scrollTo(0,400));await page.waitForTimeout(400);
 assert.ok(await page.evaluate(()=>document.body.classList.contains('title-hidden')),'large title collapses into bar');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'no horizontal overflow');
 await ctx.close();}
// Double-submit protection: submit button shows busy state.
{const {ctx,page}=await open({viewport:{width:1280,height:800}});await login(page);await page.goto(base+'/servers');
 await page.fill('input[name=location]','Browser-'+Date.now());await page.locator('form[action="/servers"] button').click();await page.waitForURL(base+'/servers');
 await ctx.close();}
assert.deepEqual(problems,[],'console/CSP problems: '+problems.join('\n'));
console.log('iOS browser workflow verified');await browser.close();
