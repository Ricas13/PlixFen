import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
// Motion polish: content below the fold is revealed as it scrolls in (never left hidden), key figures count up and end on the exact server value,
// the theme switch cross-fades, nothing logs errors, and reduced-motion users get no hidden or animated content.
const {chromium}=createRequire(process.env.PLAYWRIGHT_REQUIRE_FROM??'/usr/lib/node_modules/')('playwright');
const base=process.env.BASE??'http://127.0.0.1:3000';const browser=await chromium.launch();const problems=[];
const login=async page=>{await page.goto(base+'/login');await page.fill('input[name=email]','admin@example.test');await page.fill('input[name=password]','test-password-very-long');await Promise.all([page.waitForURL(base+'/'),page.click('button')]);};
for(const reduced of [false,true]){
 const ctx=await browser.newContext({viewport:{width:1100,height:700},reducedMotion:reduced?'reduce':'no-preference'});const page=await ctx.newPage();
 page.on('console',m=>{if(m.type()==='error'&&!/status of (401|403|404)|ERR_NAME_NOT_RESOLVED|ERR_TUNNEL_CONNECTION_FAILED/.test(m.text()))problems.push(m.text());});page.on('pageerror',e=>problems.push(e.message));
 await login(page);await page.goto(base+'/growth?range=12m');await page.waitForTimeout(300);
 const total=await page.locator('.main>*, .grid>*, .viz-grid-2>*').count();assert.ok(total>3);
 const hiddenAtLoad=await page.locator('.pre').count();
 if(reduced)assert.equal(hiddenAtLoad,0,'reduced motion never hides content');else assert.ok(hiddenAtLoad>0,'below-the-fold content waits to be scrolled into view');
 // Scroll down: everything is revealed, nothing stays hidden.
 await page.evaluate(async()=>{for(let y=0;y<=document.body.scrollHeight;y+=300){scrollTo(0,y);await new Promise(r=>setTimeout(r,90));}});await page.waitForTimeout(900);
 assert.equal(await page.locator('.pre').count(),0,'every section is visible after scrolling (reduced='+reduced+')');
 // Key figures end on the exact text the server rendered.
 const served=await (await page.request.get(base+'/growth?range=12m')).text();const final=await page.$$eval('.kpi .stat',e=>e.map(x=>x.textContent.trim()));
 for(const t of final)assert.ok(served.includes('>'+t.replace(/&/g,'&amp;')+'<'),'figure "'+t+'" matches the server value');
 if(!reduced){
  // Theme switch: the cross-fade class is applied briefly and removed again.
  await page.evaluate(()=>scrollTo(0,0));await page.click('.theme-toggle');assert.ok(await page.evaluate(()=>document.documentElement.classList.contains('theming')),'theme change cross-fades');await page.waitForTimeout(700);assert.ok(!(await page.evaluate(()=>document.documentElement.classList.contains('theming'))));
  assert.equal(await page.evaluate(()=>document.documentElement.getAttribute('data-theme')),'light');
 }
 await ctx.close();
}
assert.deepEqual(problems,[],'console errors: '+problems.join('\n'));
console.log('Motion polish verified: scroll reveal, count-up, theme cross-fade and reduced-motion behaviour');await browser.close();
