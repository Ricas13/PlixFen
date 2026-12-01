import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';
import {setCurrency,getCurrency} from '../packages/db/preferences.ts';
await migrate();
const R=()=>randomUUID(),A=R(),B=R(),sa=R(),sb=R(),admin=R(),cust=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const act=(o:string,s:string,u:string)=>({organisationId:o,sellerId:s,userId:u});
try{
 for(const [o,s] of [[A,sa],[B,sb]] as const){await q('INSERT INTO organisations VALUES($1,$2)',[o,'Cur '+o.slice(0,4)]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);}
 for(const [u,o,s,r] of [[admin,A,sa,'admin'],[cust,A,sa,'customer']] as const){await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@e.test']);await q('INSERT INTO memberships VALUES($1,$2,$3,$4)',[o,s,u,r]);}
 assert.equal(await getCurrency(A,sa),null);
 assert.deepEqual(await setCurrency(act(A,sa,admin),'zł'),{ok:true,code:'PLN'});assert.equal(await getCurrency(A,sa),'PLN');assert.equal(await getCurrency(B,sb),null,'per seller');
 const amb=await setCurrency(act(A,sa,admin),'$');assert.equal(amb.ok,false);assert.equal(await getCurrency(A,sa),'PLN','an ambiguous entry changes nothing');assert.equal((await setCurrency(act(A,sa,admin),'JPY')).ok,false);
 assert.deepEqual(await setCurrency(act(A,sa,admin),'sek'),{ok:true,code:'SEK'});assert.equal(await getCurrency(A,sa),'SEK');
 await assert.rejects(setCurrency(act(A,sa,cust),'EUR'),/forbidden/);await assert.rejects(setCurrency(act(B,sb,admin),'EUR'),/forbidden/);
 const audit=(await q("SELECT metadata FROM audit_events WHERE organisation_id=$1 AND action='settings.currency' ORDER BY created_at",[A])).rows.map(r=>r.metadata.currency);assert.deepEqual(audit,['PLN','SEK']);
 // The old three-currency CHECK constraints are gone: other supported currencies can be stored.
 const left=(await q("SELECT conrelid::regclass::text t FROM pg_constraint WHERE contype='c' AND pg_get_constraintdef(oid) LIKE '%GBP%' AND pg_get_constraintdef(oid) LIKE '%USD%' AND pg_get_constraintdef(oid) LIKE '%EUR%'")).rows;assert.deepEqual(left,[],'no remaining GBP/USD/EUR-only constraints');
 console.log('Seller currency preference (symbol/code), ambiguity handling, roles, audit and relaxed constraints verified');
}finally{await pool.end();}
