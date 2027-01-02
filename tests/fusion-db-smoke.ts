import assert from 'node:assert/strict';
import {removeOrganisations} from './support/organisations.ts';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {globalSearch} from '../packages/db/search.ts';
import {attentionItems} from '../packages/db/attention.ts';
import {addExpense,voidExpense,listExpenses,profitAfterCosts} from '../packages/db/expenses.ts';
import {confirmIdentity,isSteppedUp} from '../packages/db/step-up.ts';
import {hashPassword} from '../packages/domain/passwords.ts';
import {digest} from '../packages/domain/passwords.ts';
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),ua=R(),ub=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const actA={organisationId:A,sellerId:sa,userId:ua},actB={organisationId:B,sellerId:sb,userId:ub};
const day=(n:number)=>new Date(Date.now()-n*86400000).toISOString().slice(0,10);
try{
 for(const [o,s,u] of [[A,sa,ua],[B,sb,ub]] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Fu '+o.slice(0,4)]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@e.test']);}
 // ---- search: own records only, wildcards literal
 for(const [o,s,n,e] of [[A,sa,'Alice Anders','alice@a.test'],[A,sa,'Bob 100%','bob@a.test'],[B,sb,'Alice Bravo','alice@b.test']] as const)await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[o,s,R(),e,n]);
 const pl=R();await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[B,sb,pl]);await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,billing,streams) VALUES($1,$2,$3,$4,1,'Alice Special','jellyfin',1000,'GBP',30,'recurring',3)",[B,sb,pl,R()]);
 const adm={organisationId:A,sellerId:sa,role:'admin' as const};
 const s1=await globalSearch(adm,'alice',[{href:'/plans',label:'Plans'}]);const all=JSON.stringify(s1);
 assert.ok(all.includes('alice@a.test'));assert.ok(!all.includes('alice@b.test')&&!all.includes('Alice Bravo')&&!all.includes('Alice Special'),'search never crosses tenants');
 assert.equal((await globalSearch(adm,'%',[])).total,0,'a lone % is not a wildcard');assert.equal((await globalSearch(adm,'_ob',[])).total,0,'_ is not a wildcard');
 assert.equal((await globalSearch(adm,'100%',[])).groups[0]!.hits[0]!.title,'Bob 100%');assert.equal((await globalSearch(adm,'a',[])).total,0,'too short');
 assert.equal((await globalSearch(adm,"x' OR 1=1 --",[])).total,0);assert.equal((await globalSearch(adm,'pla',[{href:'/plans',label:'Plans'}])).groups[0]!.hits[0]!.href,'/plans');
 // ---- attention: counts only own, ranked
 assert.deepEqual((await attentionItems(adm)).filter(i=>!['no_payments','terms_missing'].includes(i.key)).map(i=>i.key),[],'clean workspace has nothing to do');
 await q("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload,state,attempts) VALUES($1,$2,$3,$4,'create_account','{}','failed',3)",[A,sa,R(),'k'+R()]);
 await q("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload,state,attempts) VALUES($1,$2,$3,$4,'create_account','{}','failed',3)",[B,sb,R(),'k'+R()]);
 await q("INSERT INTO custom_domains(organisation_id,seller_id,id,hostname,token,state) VALUES($1,$2,$3,'shop.example.org',$4,'failed')",[A,sa,R(),'plixfen-verify='+R().replace(/-/g,'')]);
 const items=await attentionItems(adm);assert.equal(items[0]!.key,'failed_jobs');assert.equal(items[0]!.count,1,'only this tenant\'s failed job');assert.ok(items.some(i=>i.key==='domains'));
 assert.ok(items.findIndex(i=>i.key==='failed_jobs')<items.findIndex(i=>i.key==='domains'),'critical before warning');
 const bItems=await attentionItems({organisationId:B,sellerId:sb,role:'admin'});assert.equal(bItems.find(i=>i.key==='failed_jobs')!.count,1);assert.equal(bItems.find(i=>i.key==='domains'),undefined);
 // ---- expenses
 const e1=await addExpense(actA,{date:day(3),category:'servers',description:'=Hetzner',amount:'1,200.50',currency:'GBP'});await addExpense(actA,{date:day(1),category:'licences',description:'Plex Pass',amount:'4.99',currency:'GBP'});await addExpense(actA,{date:day(2),category:'software',description:'',amount:'10',currency:'USD'});
 await assert.rejects(addExpense(actA,{date:day(0),category:'nope',description:'',amount:'1',currency:'GBP'}),/invalid_form/);await assert.rejects(addExpense(actA,{date:day(0),category:'other',description:'',amount:'-1',currency:'GBP'}),/invalid_amount/);
 await assert.rejects(addExpense(actA,{date:day(0),category:'other',description:'',amount:'1',currency:'XXX'}),/invalid_form/);await assert.rejects(addExpense(actA,{date:'2031-01-01',category:'other',description:'',amount:'1',currency:'GBP'}),/invalid_date/);
 await addExpense(actB,{date:day(1),category:'other',description:'B secret',amount:'999',currency:'GBP'});
 assert.equal((await listExpenses(actA)).length,3);assert.ok(!JSON.stringify(await listExpenses(actA)).includes('B secret'));
 let p=await profitAfterCosts(actA,'30d','GBP');assert.equal(p.currency,'GBP');assert.equal(p.totals.costs,120050+499);assert.equal(p.totals.profit,-(120050+499),'no sales: profit is minus costs');
 assert.deepEqual(p.otherCurrencies,[{currency:'USD',amount:1000}],'other currencies are listed, not converted');assert.equal(p.byCategory[0]!.category,'servers');assert.equal(p.profit.length,30);
 await assert.rejects(voidExpense(actA,R()),/expense_not_found/);await assert.rejects(voidExpense(actA,(await listExpenses(actB))[0]!.id),/expense_not_found/,'cannot void another tenant\'s expense');
 await voidExpense(actA,e1);await assert.rejects(voidExpense(actA,e1),/expense_not_found/,'void is once only');
 p=await profitAfterCosts(actA,'30d','GBP');assert.equal(p.totals.costs,499,'voided expenses drop out of totals');assert.equal((await listExpenses(actA)).length,3,'but the record stays');
 // ---- step-up: wrong password / right password / throttle
 const pw='correct horse battery staple';await q('UPDATE users SET password_hash=$2 WHERE id=$1',[ua,await hashPassword(pw)]);
 await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[A,sa,ua]);const tok=digest('step-token-'+R());await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[tok,R(),A,sa,ua]);
 assert.equal(await isSteppedUp(tok),false);assert.equal(await confirmIdentity(ua,tok,'wrong password here','') ,'wrong');assert.equal(await isSteppedUp(tok),false);
 assert.equal(await confirmIdentity(ua,tok,pw,''),'ok');assert.equal(await isSteppedUp(tok),true);
 await q("UPDATE web_sessions SET stepped_up_at=now()-interval '11 minutes' WHERE token_hash=$1",[tok]);assert.equal(await isSteppedUp(tok),false,'confirmation expires');
 await q('DELETE FROM rate_limits WHERE key=$1',['stepup:'+ua]);for(let i=0;i<5;i++)await confirmIdentity(ua,tok,'nope nope nope nope','');
 assert.equal(await confirmIdentity(ua,tok,pw,''),'locked','correct password is refused while locked');await q('DELETE FROM rate_limits WHERE key=$1',['stepup:'+ua]);
 assert.equal(await confirmIdentity(R(),tok,pw,''),'wrong','unknown user never confirms');
 console.log('Search, attention queue, expenses and step-up checks passed');
}finally{
 for(const o of [A,B]){await q('DELETE FROM inbox_notifications WHERE organisation_id=$1',[o]);await q('DELETE FROM platform_usage_daily WHERE organisation_id=$1',[o]);await q('DELETE FROM expenses WHERE organisation_id=$1',[o]);await q('DELETE FROM custom_domains WHERE organisation_id=$1',[o]);await q('DELETE FROM provider_jobs WHERE organisation_id=$1',[o]);await q('DELETE FROM customer_accounts WHERE organisation_id=$1',[o]);await q('DELETE FROM plan_versions WHERE organisation_id=$1',[o]);await q('DELETE FROM plans WHERE organisation_id=$1',[o]);await q('DELETE FROM web_sessions WHERE organisation_id=$1',[o]);await q('DELETE FROM memberships WHERE organisation_id=$1',[o]);await q('DELETE FROM audit_events WHERE organisation_id=$1',[o]);await q('DELETE FROM sellers WHERE organisation_id=$1',[o]);await removeOrganisations(q,[o]);}
 for(const u of [ua,ub])await q('DELETE FROM users WHERE id=$1',[u]);await pool.end();
}
