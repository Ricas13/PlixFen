import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';import {pool,migrate} from '../packages/db/connection.ts';import {applyCredit} from '../packages/db/ledger.ts';import {enqueueJob,claimJob,finishJob} from '../packages/db/jobs.ts';
import {removeOrganisations} from './support/organisations.ts';
await migrate();const org=randomUUID(),seller=randomUUID(),other=randomUUID(),key=randomUUID();
try{
 await pool.query('INSERT INTO organisations VALUES($1,$2)',[org,'CI ledger']);await pool.query("INSERT INTO sellers VALUES($1,$2,'reseller')",[org,seller]);await pool.query("INSERT INTO reseller_agreements(organisation_id,seller_id,mode,status) VALUES($1,$2,'credits','active')",[org,seller]);await pool.query('INSERT INTO credit_wallets VALUES($1,$2,0)',[org,seller]);const scope={organisationId:org,sellerId:seller};
 assert.equal((await applyCredit(scope,'fund',1000n,'test')).balance,1000n);
 assert.equal((await applyCredit(scope,'fund',1000n,'test')).duplicate,true);
 await assert.rejects(applyCredit(scope,'fund',999n,'test'),/idempotency_conflict/);
 const outcomes=await Promise.allSettled([applyCredit(scope,'one',-800n,'test'),applyCredit(scope,'two',-800n,'test')]);assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);
 const wallet=await pool.query('SELECT balance_units FROM credit_wallets WHERE organisation_id=$1 AND seller_id=$2',[org,seller]);assert.equal(wallet.rows[0].balance_units,'200');
 await assert.rejects(applyCredit({organisationId:other,sellerId:seller},'bad',100n,'test'),/wallet_not_found/);
 const job=await enqueueJob(scope,key,'ci-test',{a:1});assert.equal((await enqueueJob(scope,key,'ci-test',{a:1})).id,job.id);
 await assert.rejects(enqueueJob(scope,key,'ci-test',{a:2}),/job_idempotency_conflict/);
 const claimed=await claimJob('ci-test');assert.equal(claimed.id,job.id);assert.equal(await claimJob('ci-test'),undefined);assert.equal(await finishJob(randomUUID(),true),false);assert.equal(await finishJob(claimed.lease_token,true),true);
 console.log('Commerce database invariants passed');
}finally{await pool.query('DELETE FROM provider_jobs WHERE organisation_id=$1',[org]);await pool.query('DELETE FROM credit_entries WHERE organisation_id=$1',[org]);await pool.query('DELETE FROM credit_wallets WHERE organisation_id=$1',[org]);await pool.query('DELETE FROM reseller_agreements WHERE organisation_id=$1',[org]);await pool.query('DELETE FROM sellers WHERE organisation_id=$1',[org]);await removeOrganisations((sql,args)=>pool.query(sql,args),[org]);await pool.end();}
