// Real-browser test of the guided tour for a brand-new administrator: welcome balloon, dim + blur around one element at a time, a balloon beside it with an
// example, Back / Next, keyboard, phone layout, and "Not now". Server on :3000; creates (and removes) its own workspace.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const {chromium}=createRequire(process.env.PLAYWRIGHT_REQUIRE_FROM??'/usr/lib/node_modules/')('playwright');
const base='http://127.0.0.1:3000',shots=process.env.SHOT_DIR??'/tmp';
// SQL runs through TOUR_SQL (a psql command, e.g. "docker compose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U plixfen -d plixfen" in CI) or a direct connection (PG* variables).
// Every value interpolated below is a UUID or hex string generated here, never user input.
const viaCmd=process.env.TOUR_SQL;const pg=viaCmd?null:(await import('pg')).default; // only needed for a direct connection; the CI runner has no node_modules
const db=viaCmd?null:new pg.Client({host:process.env.PGHOST,user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE??'plixfen'});if(db)await db.connect();
const q=async sql=>{if(!viaCmd)return db.query(sql);const [cmd,...args]=viaCmd.split(' ');const r=spawnSync(cmd,[...args,'-c',sql],{encoding:'utf8'});if(r.status!==0){const e=new Error(r.stderr);e.code=/permission denied/.test(r.stderr)?'42501':/violates foreign key/.test(r.stderr)?'23503':'';throw e;}return r;};
const R=()=>randomUUID();
const mkWorkspace=async()=>{const org=R(),seller=R(),u=R(),raw=randomBytes(32).toString('hex'),th=createHash('sha256').update(raw).digest('hex'),csrf=randomBytes(32).toString('hex');
 await q(`INSERT INTO organisations VALUES('${org}','Tour ${org.slice(0,4)}');INSERT INTO sellers VALUES('${org}','${seller}','admin');INSERT INTO users(id,email) VALUES('${u}','${u}@tour.test');INSERT INTO memberships VALUES('${org}','${seller}','${u}','admin');INSERT INTO web_sessions VALUES('${th}','${csrf}','${org}','${seller}','${u}',now()+interval '1 hour');`);return {org,seller,u,raw};};
const browser=await chromium.launch();const problems=[];
const open=async(ws,opts)=>{const ctx=await browser.newContext(opts);await ctx.addCookies([{name:'plixfen_session',value:ws.raw,url:base}]);const page=await ctx.newPage();
 page.on('console',m=>{if(['error','warning'].includes(m.type())&&!/ERR_TUNNEL_CONNECTION_FAILED|status of 40[0-9]|ViewTran/.test(m.text()))problems.push(m.text());});page.on('pageerror',e=>{if(!/ViewTran|Transition was aborted/.test(String(e)))problems.push('pageerror: '+e);});return {ctx,page};};
const created=[];
try{
 // ---- Desktop: welcome -> ten steps -> finish
 const ws=await mkWorkspace();created.push(ws);const {ctx,page}=await open(ws,{viewport:{width:1360,height:860}});
 await page.goto(base+'/');await page.waitForSelector('.coach-welcome');await page.waitForTimeout(700);
 assert.equal(await page.locator('.coach-shade').count(),4,'page is dimmed behind the welcome');
 assert.ok(await page.evaluate(()=>/blur/.test(getComputedStyle(document.querySelector('.coach-shade')).backdropFilter)),'the dim layer also blurs');
 assert.ok(await page.evaluate(()=>{const c=document.querySelector('.coach-welcome').getBoundingClientRect();return c.left>=0&&c.right<=innerWidth&&c.top>=0&&c.bottom<=innerHeight;}),'welcome fits the screen');
 await page.screenshot({path:shots+'/tour-welcome.png'});
 await Promise.all([page.waitForURL(/\/servers\?guide=server/),page.click('.coach-welcome .coach-next')]);await page.waitForSelector('.coach h3');await page.waitForTimeout(1200);
 const seen=[];
 for(let n=1;n<=10;n++){
  const info=await page.evaluate(()=>{const c=document.querySelector('.coach'),sp=document.querySelector('.coach-spot');const r=c.getBoundingClientRect();const cs=getComputedStyle(sp);const s=sp.getBoundingClientRect();
   return {title:c.querySelector('h3').innerText.replace(/Done.*$/,'').trim(),step:c.querySelector('.coach-step').innerText,example:c.querySelector('.coach-example').innerText,dots:c.querySelectorAll('.coach-dots i').length,side:c.dataset.side,back:Boolean(c.querySelector('.coach-back')),
    box:{l:r.left,t:r.top,r:r.right,b:r.bottom},spot:cs.display==='none'?null:{l:s.left,t:s.top,r:s.right,b:s.bottom},vw:innerWidth,vh:innerHeight,shades:document.querySelectorAll('.coach-shade').length};});
  seen.push(info.title);assert.match(info.step,new RegExp('step '+n+' of 10','i'),'step counter');assert.ok(/for example/i.test(info.example),'example shown on '+info.title);assert.equal(info.dots,10);assert.equal(info.back,n>1,'Back only after step 1');assert.equal(info.shades,4);
  assert.ok(info.box.l>=0&&info.box.t>=0&&info.box.r<=info.vw&&info.box.b<=info.vh,'balloon is fully on screen at step '+n+' ('+info.side+')');
  if(info.spot&&['right','left','below','above'].includes(info.side)){const o=!(info.box.r<=info.spot.l||info.box.l>=info.spot.r||info.box.b<=info.spot.t||info.box.t>=info.spot.b);assert.equal(o,false,'balloon sits beside, not on top of, the highlighted element at step '+n);}
  if(n===1)assert.equal(info.side,'right','at laptop width the balloon fits beside the form at step 1 (narrowing if needed)');
  if(n===1||n===5)await page.screenshot({path:shots+'/tour-step'+n+'.png'});
  if(n<10){await Promise.all([page.waitForURL(/guide=/,{timeout:15000}).catch(()=>{}),page.click('.coach-next')]);await page.waitForSelector('.coach h3');await page.waitForTimeout(900);}
 }
 assert.equal(new Set(seen).size,10,'ten different steps: '+seen.join(' | '));
 // Back returns to the previous step; the arrow keys do the same
 await page.goto(base+'/plans?guide=plan');await page.waitForSelector('.coach');const t5=await page.locator('.coach h3').innerText();await page.click('.coach-back');await page.waitForSelector('.coach');assert.notEqual(await page.locator('.coach h3').innerText(),t5,'Back goes to the previous step');
 await page.keyboard.press('ArrowRight');await page.waitForTimeout(700);assert.equal((await page.locator('.coach h3').innerText()).trim(),t5.trim(),'ArrowRight = Next');
 await page.keyboard.press('Escape');await page.waitForTimeout(500);assert.equal(await page.locator('.coach').count(),0,'Esc pauses the tour');assert.equal(await page.locator('.coach-shade').count(),0,'the dim goes away');
 // Finish on the last step returns to the overview
 await page.goto(base+'/security?guide=security');await page.waitForSelector('.coach');assert.equal((await page.locator('.coach-next').innerText()).trim(),'Finish');await Promise.all([page.waitForURL(base+'/'),page.click('.coach-next')]);
 await ctx.close();
 // ---- Reduced motion: no fade animation on the dim layer
 {const w=await mkWorkspace();created.push(w);const o=await open(w,{viewport:{width:1360,height:860},reducedMotion:'reduce'});await o.page.goto(base+'/servers?guide=server');await o.page.waitForSelector('.coach');
  assert.equal(await o.page.evaluate(()=>getComputedStyle(document.querySelector('.coach-shade')).animationName),'none');await o.ctx.close();}
 // ---- Phone: balloon above the tab bar, element visible above it
 {const w=await mkWorkspace();created.push(w);const o=await open(w,{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await o.page.goto(base+'/');await o.page.waitForSelector('.coach-welcome');await o.page.waitForTimeout(600);await o.page.screenshot({path:shots+'/tour-phone-welcome.png'});
  await Promise.all([o.page.waitForURL(/guide=server/),o.page.locator('.coach-welcome .coach-next').tap()]);await o.page.waitForSelector('.coach h3');await o.page.waitForTimeout(1500);
  const m=await o.page.evaluate(()=>{const c=document.querySelector('.coach').getBoundingClientRect(),t=document.querySelector('.tabbar').getBoundingClientRect(),s=document.querySelector('.coach-spot').getBoundingClientRect(),hb=document.querySelector('.top').getBoundingClientRect().bottom;return {hb,cb:c.bottom,tt:t.top,ct:c.top,sb:s.bottom,st:s.top,vh:innerHeight};});
  assert.ok(m.cb<=m.tt+2&&m.ct>=0,'phone balloon sits above the tab bar');assert.ok(m.st<m.ct,'the highlighted element starts above the balloon');assert.ok(Math.min(m.sb,m.ct)-Math.max(m.st,m.hb)>=150,'at least 150px of the highlighted element stay visible above the balloon on a phone');
  await o.page.screenshot({path:shots+'/tour-phone-step1.png'});await o.ctx.close();}
 // ---- "Not now" dismisses the tour for good
 {const w=await mkWorkspace();created.push(w);const o=await open(w,{viewport:{width:1360,height:860}});await o.page.goto(base+'/');await o.page.waitForSelector('.coach-welcome');
  await Promise.all([o.page.waitForURL(base+'/'),o.page.click('.coach-welcome button')]);await o.page.waitForTimeout(500);assert.equal(await o.page.locator('.coach-welcome').count(),0,'welcome is gone after Not now');
  await o.page.reload();await o.page.waitForTimeout(500);assert.equal(await o.page.locator('.coach-welcome').count(),0,'and does not come back');assert.equal(await o.page.locator('.coach-shade').count(),0);await o.ctx.close();}
 assert.deepEqual(problems,[],'no console problems');console.log('Guided tour verified: welcome, 10 steps with examples, balloon placement, Back/keyboard, phone, Not now');
}finally{
 const soft=async sql=>{try{await q(sql);}catch(e){if(!['42501','23503',''].includes(e.code))throw e;}};
 for(const w of created){for(const t of ['onboarding_state','web_sessions','memberships','audit_events','portal_activity','sellers'])await soft(`DELETE FROM ${t} WHERE organisation_id='${w.org}'`);await soft(`DELETE FROM organisations WHERE id='${w.org}'`);await soft(`DELETE FROM users WHERE id='${w.u}'`);}
 await browser.close();if(db)await db.end();
}
