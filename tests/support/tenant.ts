import {randomUUID} from 'node:crypto';
import {publishVersion} from '../../packages/db/storefront.ts';
type Q=(sql:string,args?:unknown[])=>Promise<{rows:any[];rowCount:number|null}>;
// A tenant with one administrator, one customer (with a login), a connected sandbox server and a published plan: enough to sell and to grant access.
export async function mkTenant(q:Q,opts:{name?:string;price?:number;currency?:string;days?:number}={}){
 const R=()=>randomUUID();const org=R(),seller=R(),admin=R(),customer=R(),cuser=R(),server=R(),library=R(),plan=R(),version=R();
 await q('INSERT INTO organisations VALUES($1,$2)',[org,opts.name??'Fixture '+org.slice(0,4)]);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);
 await q('INSERT INTO users(id,email) VALUES($1,$2),($3,$4)',[admin,admin+'@fx.test',cuser,cuser+'@fx.test']);
 await q("INSERT INTO memberships VALUES($1,$2,$3,'admin'),($1,$2,$4,'customer')",[org,seller,admin,cuser]);
 await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,seller,customer,cuser+'@fx.test','Fixture customer']);
 await q('INSERT INTO customer_user_links VALUES($1,$2,$3,$4)',[org,seller,customer,cuser]);
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at,max_active_customers,sandbox_only,customer_url) VALUES($1,$2,'silo','London',true,true,now(),100,true,'https://media.example.test')",[org,server]);
 await q('INSERT INTO discovered_libraries(organisation_id,server_id,external_id,name) VALUES($1,$2,$3,$4)',[org,server,'lib1','Movies']);
 await q('INSERT INTO library_groups VALUES($1,$2,$3)',[org,library,'Movies']);await q('INSERT INTO library_mappings VALUES($1,$2,$3,$4)',[org,server,library,'lib1']);
 await q('INSERT INTO plans(organisation_id,seller_id,id) VALUES($1,$2,$3)',[org,seller,plan]);
 await q("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,$5,'silo',$6,$7,$8,2,'one_time')",[org,seller,plan,version,'Standard HD',opts.price??600,opts.currency??'GBP',opts.days??30]);
 await q("INSERT INTO plan_servers VALUES($1,$2,$3,$4,'silo')",[org,seller,version,server]);await q('INSERT INTO plan_libraries VALUES($1,$2,$3,$4)',[org,seller,version,library]);
 const actor={organisationId:org,sellerId:seller,userId:admin};await publishVersion({...actor,role:'admin'} as any,version);
 const extraCustomer=async(email:string,name='Extra customer')=>{const id=R();await q('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[org,seller,id,email,name]);return id;};
 const cleanup=async()=>{const soft=async(sql:string)=>{try{await q(sql,[org]);}catch(e:any){if(!['42501','23503','P0001'].includes(e.code))throw e;}};
  for(const t of ['problem_reports','service_notices','referrals','referral_codes','referral_settings','payment_exceptions','payment_disputes','dispute_settings','manual_grants','provider_jobs','subscription_access_holds','desired_access','paid_value_intervals','payment_refund_totals','payment_transactions','checkout_funding','checkout_intents','merchant_accounts','commercial_subscriptions','customer_user_links','customer_accounts','plan_libraries','plan_servers','plan_versions','plans','library_mappings','library_groups','discovered_libraries','media_servers','web_sessions','memberships','audit_events','portal_activity','inbox_notifications','sellers'])await soft('DELETE FROM '+t+' WHERE organisation_id=$1');
  await soft('DELETE FROM platform_usage_daily WHERE organisation_id=$1');await soft('DELETE FROM inbox_notifications WHERE organisation_id=$1');
  await soft('DELETE FROM organisations WHERE id=$1');for(const u of [admin,cuser])try{await q('DELETE FROM users WHERE id=$1',[u]);}catch{}};
 return {org,seller,admin,customer,cuser,server,version,plan,library,actor,extraCustomer,cleanup};
}
