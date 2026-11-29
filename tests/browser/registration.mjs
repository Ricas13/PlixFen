// Real-browser registration journey: admin enables registration; a visitor registers, signs in, switches storefronts.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const {chromium}=createRequire(process.env.PLAYWRIGHT_REQUIRE_FROM??'/usr/lib/node_modules/')('playwright');
const base='http://127.0.0.1:3000';const browser=await chromium.launch();const problems=[];
const open=async()=>{const ctx=await browser.newContext({viewport:{width:1280,height:800}});const page=await ctx.newPage();page.on('console',m=>{if(m.type()==='error')problems.push(m.text());});return {ctx,page};};
const signIn=async(page,email,password)=>{await page.goto(base+'/login');await page.fill('input[name=email]',email);await page.fill('input[name=password]',password);await Promise.all([page.waitForURL(base+'/'),page.click('button')]);};
const admin=await open();await signIn(admin.page,'admin@example.test','test-password-very-long');
await admin.page.goto(base+'/storefront');
const seller=(await admin.page.locator('a[href^="/shop/"]').first().getAttribute('href')).split('/')[2];
const toggle=async on=>{await admin.page.goto(base+'/storefront');const sw=admin.page.locator('input.switch[name=enabled]');on?await sw.check():await sw.uncheck();await admin.page.locator('form[action="/storefront/registration"] button').click();await admin.page.waitForURL(base+'/storefront');};
// Closed by default / when disabled.
const guest=await open();await toggle(false);assert.equal((await guest.page.goto(base+'/shop/'+seller+'/register')).status(),404);
await toggle(true);
assert.equal(await admin.page.locator('input.switch[name=enabled]').isChecked(),true);
// Honeypot submissions are silently neutral and create nothing.
await guest.page.goto(base+'/shop/'+seller+'/register');await guest.page.waitForTimeout(3500);
const email='visitor-'+Date.now()+'@example.test',password='visitor-password-1234';
await guest.page.fill('input[name=name]','Visitor');await guest.page.fill('input[name=email]',email);await guest.page.fill('input[name=password]',password);
await guest.page.locator('input[name=website]').evaluate(e=>{e.value='http://spam.test';});await guest.page.click('button.button');await guest.page.waitForLoadState();
await guest.page.goto(base+'/login');await guest.page.fill('input[name=email]',email);await guest.page.fill('input[name=password]',password);await guest.page.click('button');await guest.page.waitForTimeout(800);assert.match(guest.page.url(),/\/login$/,'honeypot registration must not create an account');
// Instant submissions (no minimum fill time) are rejected neutrally.
await guest.page.goto(base+'/shop/'+seller+'/register');await guest.page.fill('input[name=name]','Visitor');await guest.page.fill('input[name=email]',email);await guest.page.fill('input[name=password]',password);await guest.page.click('button.button');await guest.page.waitForLoadState();
// Legitimate registration.
await guest.page.goto(base+'/shop/'+seller+'/register');await guest.page.waitForTimeout(3500);await guest.page.fill('input[name=name]','Visitor');await guest.page.fill('input[name=email]',email);await guest.page.fill('input[name=password]',password);await guest.page.click('button.button');await guest.page.waitForLoadState();
assert.match(await guest.page.locator('main').innerText(),/account is ready/i);
await signIn(guest.page,email,password);assert.match(await guest.page.locator('main').innerText(),/Visitor/);
await guest.page.goto(base+'/accounts');assert.match(await guest.page.locator('main').innerText(),/Current/);
assert.equal((await guest.page.goto(base+'/servers')).status(),403,'customers cannot reach admin screens');
assert.deepEqual(problems.filter(p=>!/status of (401|403|404)/.test(p)),[],'console errors');
console.log('Registration journey verified in browser');await browser.close();
