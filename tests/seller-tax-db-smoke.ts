import assert from 'node:assert/strict';
import {pool,migrate} from '../packages/db/connection.ts';
import {saveSellerTax,currentSellerTax,taxRateAt} from '../packages/db/seller-tax.ts';
import {mkTenant} from './support/tenant.ts';
await migrate();const q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const A=await mkTenant(q),B=await mkTenant(q);
try{
 assert.equal(await currentSellerTax(A.org,A.seller),null);
 await assert.rejects(saveSellerTax({...A.actor,userId:A.cuser},{rateBps:2000,label:'VAT',legalName:null,registrationNumber:null}),/forbidden/);
 await saveSellerTax(A.actor,{rateBps:2000,label:'VAT',legalName:'Joe Ltd',registrationNumber:'GB1'});
 const before=new Date(Date.now()-3600_000),after=new Date(Date.now()+3600_000);
 assert.equal(await taxRateAt(A.org,A.seller,before),null,'a payment before any rate was set has no tax line');
 assert.equal((await taxRateAt(A.org,A.seller,after)).rate_bps,2000);
 await q("UPDATE seller_tax_rates SET effective_from=now()-interval '2 days' WHERE organisation_id=$1",[A.org]);
 await saveSellerTax(A.actor,{rateBps:500,label:'VAT',legalName:'Joe Ltd',registrationNumber:'GB1'});
 assert.equal((await taxRateAt(A.org,A.seller,new Date(Date.now()-86400_000))).rate_bps,2000,'earlier payments keep the rate they had');
 assert.equal((await currentSellerTax(A.org,A.seller)).rate_bps,500);
 assert.equal(await currentSellerTax(B.org,B.seller),null,'another seller is unaffected');
 assert.equal((await q("SELECT count(*)::int n FROM audit_events WHERE organisation_id=$1 AND action='seller.tax_changed'",[A.org])).rows[0].n,2);
 console.log('Seller tax checks passed');
}finally{
 for(const t of [A,B]){await q('DELETE FROM seller_tax_rates WHERE organisation_id=$1',[t.org]).catch(()=>{});}
 await A.cleanup();await B.cleanup();await pool.end();
}
