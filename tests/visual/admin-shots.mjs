// Usage: node tests/visual/admin-shots.mjs <outprefix> [paths...]  (server on :3000, bootstrap admin)
import {createRequire} from 'node:module';
const {chromium}=createRequire('/usr/lib/node_modules/')('playwright');
const [out,...paths]=process.argv.slice(2);const pages=paths.length?paths:['/','/plans','/payments'];
const base='http://127.0.0.1:3000';const browser=await chromium.launch();
for(const [name,opts] of [['desktop-light',{viewport:{width:1280,height:800},colorScheme:'light'}],['desktop-dark',{viewport:{width:1280,height:800},colorScheme:'dark'}],['mobile-light',{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,colorScheme:'light'}],['mobile-dark',{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,colorScheme:'dark'}]]){
 const ctx=await browser.newContext(opts);const page=await ctx.newPage();
 await page.goto(base+'/login');await page.fill('input[name=email]','admin@example.test');await page.fill('input[name=password]','test-password-very-long');await page.click('button');await page.waitForURL(base+'/');
 for(const p of pages){await page.goto(base+p);await page.waitForTimeout(700);const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);await page.screenshot({path:`${out}-${name}-${p.replace(/\W/g,'_')}.png`,fullPage:false});console.log(name,p,'overflow',overflow);}
 await ctx.close();
}
await browser.close();
