// Usage: node tests/visual/shots.mjs <url> <outprefix>
import {createRequire} from 'node:module';
const {chromium}=createRequire('/usr/lib/node_modules/')('playwright');
const [url,out]=process.argv.slice(2);
const browser=await chromium.launch();
for(const [name,opts] of [['desktop-light',{viewport:{width:1280,height:900},colorScheme:'light'}],['desktop-dark',{viewport:{width:1280,height:900},colorScheme:'dark'}],['mobile-light',{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,colorScheme:'light'}],['mobile-dark',{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,colorScheme:'dark'}]]){
 const ctx=await browser.newContext(opts);const page=await ctx.newPage();await page.goto(url);
 const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth);
 await page.screenshot({path:`${out}-${name}.png`,fullPage:true});console.log(name,'horizontal overflow:',overflow);await ctx.close();
}
await browser.close();
