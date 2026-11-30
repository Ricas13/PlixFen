// Real-browser test: the Act-as page, starting an impersonation, the banner on desktop and phone, and exiting. Creates its own workspace.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
const {chromium}=createRequire(process.env.PLAYWRIGHT_REQUIRE_FROM??'/usr/lib/node_modules/')('playwright');
const base='http://127.0.0.1:3000',shots=process.env.SHOT_DIR??'/tmp';
const viaCmd=process.env.TOUR_SQL;const pg=viaCmd?null:(await import('pg')).default;const db=viaCmd?null:new pg.Client({host:process.env.PGHOST,user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE??'plixfen'});if(db)await db.connect();
const q=async sql=>{if(!viaCmd)return db.query(sql);const [cmd,...args]=viaCmd.split(' ');const r=spawnSync(cmd,[...args,'-c',sql],{encoding:'utf8'});if(r.status!==0){const e=new Error(r.stderr);e.code=/permission denied/.test(r.stderr)?'42501':/violates foreign key/.test(r.stderr)?'23503':'';throw e;}return r;};
const R=()=>randomUUID();const org=R(),seller=R(),admin=R(),cuser=R(),cacct=R(),raw=randomBytes(32).toString('hex'),th=createHash('sha256').update(raw).digest('hex');
const browser=await chromium.launch();const problems=[];
try{
 await q(`INSERT INTO organisations VALUES('${org}','Acting ${org.slice(0,4)}');INSERT INTO sellers VALUES('${org}','${seller}','admin');INSERT INTO users(id,email) VALUES('${admin}','${admin}@act.test'),('${cuser}','sam.carter.${cuser.slice(0,6)}@act.test');INSERT INTO memberships VALUES('${org}','${seller}','${admin}','admin'),('${org}','${seller}','${cuser}','customer');INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES('${org}','${seller}','${cacct}','sam.carter.${cuser.slice(0,6)}@act.test','Sam Carter');INSERT INTO customer_user_links VALUES('${org}','${seller}','${cacct}','${cuser}');INSERT INTO web_sessions VALUES('${th}','${randomBytes(32).toString('hex')}','${org}','${seller}','${admin}',now()+interval '1 hour');UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash='${th}';`);
 for(const [tag,opts] of [['desktop',{viewport:{width:1360,height:860}}],['phone',{viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true}]]){
  const ctx=await browser.newContext(opts);await ctx.addCookies([{name:'plixfen_session',value:raw,url:base}]);const page=await ctx.newPage();
  page.on('console',m=>{if(['error','warning'].includes(m.type())&&!/ERR_TUNNEL_CONNECTION_FAILED|status of 40[0-9]|ViewTran/.test(m.text()))problems.push(m.text());});page.on('pageerror',e=>{if(!/ViewTran|Transition was aborted/.test(String(e)))problems.push('pageerror: '+e);});
  await q(`UPDATE web_sessions SET stepped_up_at=now() WHERE token_hash='${th}'`);
  await page.goto(base+'/impersonate');await page.waitForTimeout(900);assert.ok(await page.locator('.item',{hasText:'Sam Carter'}).count()===1,'the customer is offered');assert.equal(await page.locator('.item',{hasText:'Sam Carter'}).locator('.chip').innerText(),'Customer');
  await page.screenshot({path:shots+'/impersonate-'+tag+'.png'});
  const item=page.locator('.item',{hasText:'Sam Carter'});await item.locator('summary').click();await item.locator('input[name=reason]').fill('Helping with a login problem');
  await Promise.all([page.waitForURL(base+'/'),item.locator('button',{hasText:'Start'}).click()]);await page.waitForTimeout(900);
  assert.ok(await page.locator('.acting-bar').isVisible(),'banner is visible');assert.ok((await page.locator('.acting-bar').innerText()).includes('Acting as sam.carter'),'banner names who we are acting as');
  assert.ok(await page.evaluate(()=>{const b=document.querySelector('.acting-bar').getBoundingClientRect();return b.top<=1&&b.width>=innerWidth-2;}),'banner sits at the very top, full width');
  await page.goto(base+'/security');await page.waitForTimeout(600);assert.ok(await page.locator('.acting-bar').isVisible(),'banner stays on every page');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'no sideways overflow with the banner');
  await page.screenshot({path:shots+'/acting-'+tag+'.png'});
  assert.ok((await page.locator('main').innerText()).includes('Managed by the account holder'),'the security page explains instead of showing password and deletion forms');
  await Promise.all([page.waitForURL(base+'/'),page.locator('.acting-bar button').click()]);await page.waitForTimeout(700);
  assert.equal(await page.locator('.acting-bar').count(),0,'banner gone after exit');assert.ok(await page.locator('.nav a[href="/plans"], .tabbar a[href="/plans"]').count()>0,'back to the administrator view');
  await ctx.close();
 }
 assert.deepEqual(problems,[],'no console problems');console.log('Impersonation verified in a real browser: offer, start, banner (desktop and phone), blocked action, exit');
}finally{
 const soft=async sql=>{try{await q(sql);}catch(e){if(!['42501','23503',''].includes(e.code))throw e;}};
 for(const t of ['web_sessions','portal_activity','customer_user_links','customer_accounts','memberships','audit_events','sellers'])await soft(`DELETE FROM ${t} WHERE organisation_id='${org}'`);await soft(`DELETE FROM organisations WHERE id='${org}'`);await soft(`DELETE FROM users WHERE id IN ('${admin}','${cuser}')`);
 await browser.close();if(db)await db.end();
}
