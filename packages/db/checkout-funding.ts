import type {PoolClient} from 'pg';
import {pool} from './connection.ts';
import {quoteWholesale} from '../domain/wholesale.ts';
type Scope={organisationId:string;sellerId:string};
// Called only inside the transaction creating the checkout. No external call occurs here.
export async function reserveCheckoutFunding(c:PoolClient,s:Scope,id:string,customer:string,version:string,server:string){
 const scope=[s.organisationId,s.sellerId];
 const seller=await c.query('SELECT kind FROM sellers WHERE organisation_id=$1 AND id=$2',scope);if(seller.rows[0]?.kind==='admin')return;
 const r=await c.query("SELECT *,paid_through>now() AS current FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE",scope);
 const a=r.rows[0];if(!a||a.status!=='active'||a.manual_suspended_at||(a.mode==='membership'&&!a.current))throw Error('reseller_inactive');
 const v=await c.query("SELECT v.streams,v.duration_days,ARRAY(SELECT group_id FROM plan_libraries l WHERE (l.organisation_id,l.seller_id,l.version_id)=(v.organisation_id,v.seller_id,v.id)) AS groups FROM plan_versions v JOIN plan_servers ps ON (ps.organisation_id,ps.seller_id,ps.version_id)=(v.organisation_id,v.seller_id,v.id) WHERE v.organisation_id=$1 AND v.seller_id=$2 AND v.id=$3 AND ps.server_id=$4 AND v.published_at IS NOT NULL",[...scope,version,server]);if(!v.rowCount)throw Error('forbidden_resources');
 const plan=v.rows[0];const grant=await c.query('SELECT max_streams FROM reseller_server_grants WHERE organisation_id=$1 AND seller_id=$2 AND server_id=$3',[...scope,server]);const libs=await c.query('SELECT group_id FROM reseller_library_grants WHERE organisation_id=$1 AND seller_id=$2',scope);
 if(!grant.rowCount||grant.rows[0].max_streams<plan.streams||!plan.groups.every((g:string)=>libs.rows.some(x=>x.group_id===g)))throw Error('forbidden_resources');
 if(a.mode==='membership'){
 const count=await c.query(`SELECT count(DISTINCT customer_id) AS total FROM (SELECT customer_id FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND state='paid' AND period_end>now() UNION ALL SELECT customer_id FROM checkout_intents WHERE organisation_id=$1 AND seller_id=$2 AND state='pending') x`,scope);
 if(Number(count.rows[0].total)>a.customer_limit)throw Error('reseller_capacity_exhausted');
 await c.query("INSERT INTO checkout_funding VALUES($1,$2,$3,'membership',NULL,0,'reserved',now())",[...scope,id]);return;
 }
 const rate=await c.query('SELECT id,pricing FROM wholesale_rate_versions WHERE organisation_id=$1 AND seller_id=$2 AND server_id=$3 ORDER BY version DESC LIMIT 1',[...scope,server]);if(!rate.rowCount)throw Error('rate_unconfigured');
 const units=quoteWholesale(rate.rows[0].pricing,plan.streams,plan.groups,plan.duration_days);
 const w=await c.query('SELECT balance_units,reserved_units FROM credit_wallets WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',scope);
 if(!w.rowCount||BigInt(w.rows[0].balance_units)-BigInt(w.rows[0].reserved_units)<units)throw Error('insufficient_credits');
 await c.query("INSERT INTO checkout_funding VALUES($1,$2,$3,'credits',$4,$5,'reserved',now())",[...scope,id,rate.rows[0].id,units.toString()]);
 await c.query('UPDATE credit_wallets SET reserved_units=reserved_units+$3 WHERE organisation_id=$1 AND seller_id=$2',[...scope,units.toString()]);
}
// Caller holds checkout row lock. Capture/release cannot happen twice or independently of retail settlement.
export async function finalizeCheckoutFunding(c:PoolClient,org:string,seller:string,id:string,action:'capture'|'release'){
 const scope=[org,seller];
 const r=await c.query('SELECT * FROM checkout_funding WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3 FOR UPDATE',[...scope,id]);if(!r.rowCount){const s=await c.query('SELECT kind FROM sellers WHERE organisation_id=$1 AND id=$2',scope);if(action==='capture'&&s.rows[0]?.kind==='reseller')throw Error('funding_missing');return;}
 const f=r.rows[0],state=action==='capture'?'captured':'released';if(f.state===state)return;if(f.state!=='reserved')throw Error('funding_conflict');
 if(f.mode==='credits'){
 const units=BigInt(f.units);const w=await c.query('SELECT reserved_units,balance_units FROM credit_wallets WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',scope);if(!w.rowCount||BigInt(w.rows[0].reserved_units)<units||BigInt(w.rows[0].balance_units)<units)throw Error('funding_conflict');
 if(action==='capture'&&units>0n)await c.query("INSERT INTO credit_entries(organisation_id,seller_id,operation_key,delta_units,reason) VALUES($1,$2,$3,$4,'retail_checkout')",[...scope,'checkout:'+id,(-units).toString()]);
 await c.query('UPDATE credit_wallets SET reserved_units=reserved_units-$3,balance_units=balance_units-$4 WHERE organisation_id=$1 AND seller_id=$2',[...scope,f.units,action==='capture'?f.units:'0']);
 }
 await c.query('UPDATE checkout_funding SET state=$4 WHERE organisation_id=$1 AND seller_id=$2 AND checkout_id=$3',[...scope,id,state]);
}
export async function expireUnlaunchedFundedCheckouts(){
 const c=await pool.connect();try{await c.query('BEGIN');const due=await c.query("SELECT organisation_id,seller_id,id FROM checkout_intents WHERE state='pending' AND expires_at<=now() AND launch_started_at IS NULL ORDER BY expires_at FOR UPDATE SKIP LOCKED LIMIT 100");
 for(const q of due.rows){await finalizeCheckoutFunding(c,q.organisation_id,q.seller_id,q.id,'release');await c.query("UPDATE checkout_intents SET state='expired' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[q.organisation_id,q.seller_id,q.id]);}
 await c.query('COMMIT');return due.rowCount;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}

// A reseller upgrade charges the incremental resource cost at the purchased
// rate, not the current retail or wholesale price of the original entitlement.
export async function reserveProportionalUpgrade(c:PoolClient,s:Scope,id:string,sub:any,next:{id:string;streams:number;libraryGroups:readonly string[];durationDays:number},segments:any[],at:number){
 const scope=[s.organisationId,s.sellerId];const seller=await c.query('SELECT kind FROM sellers WHERE organisation_id=$1 AND id=$2',scope);if(seller.rows[0]?.kind==='admin')return;
 const a=(await c.query("SELECT *,paid_through>now() AS current FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE",scope)).rows[0];
 if(!a||a.status!=='active'||a.manual_suspended_at)throw Error('reseller_inactive');
 if(a.mode==='membership'){await reserveCheckoutFunding(c,s,id,sub.customer_id,next.id,sub.server_id);return;}
 // For credits, restrict to a single purchased interval until all multi-rate
 // and additive credit intervals have explicit per-period allocation.
 if(segments.length!==1)throw Error('change_requires_review');
 const seg=segments[0],funding=await c.query("SELECT f.rate_version_id,f.units,r.pricing FROM payment_transactions p JOIN checkout_funding f ON (f.organisation_id,f.seller_id,f.checkout_id)=(p.organisation_id,p.seller_id,p.checkout_id) JOIN wholesale_rate_versions r ON (r.organisation_id,r.seller_id,r.id)=(f.organisation_id,f.seller_id,f.rate_version_id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND p.id=$3 AND f.state='captured' AND f.mode='credits' AND r.server_id=$4",[...scope,seg.payment_id,sub.server_id]);if(!funding.rowCount)throw Error('change_requires_review');
 const f=funding.rows[0],prior=quoteWholesale(f.pricing,sub.streams,sub.groups,sub.duration_days),target=quoteWholesale(f.pricing,next.streams,next.libraryGroups,next.durationDays);
 if(prior!==BigInt(f.units)||target<prior)throw Error('change_requires_review');
 const start=new Date(seg.starts_at).getTime(),end=new Date(seg.ends_at).getTime(),remaining=BigInt(end-at),duration=BigInt(end-start);
 if(remaining<=0n||duration<=0n||remaining>duration)throw Error('change_requires_review');
 const units=((target-prior)*remaining+duration-1n)/duration;
 const w=await c.query('SELECT balance_units,reserved_units FROM credit_wallets WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',scope);if(!w.rowCount||BigInt(w.rows[0].balance_units)-BigInt(w.rows[0].reserved_units)<units)throw Error('insufficient_credits');
 await c.query("INSERT INTO checkout_funding VALUES($1,$2,$3,'credits',$4,$5,'reserved',now())",[...scope,id,f.rate_version_id,units.toString()]);await c.query('UPDATE credit_wallets SET reserved_units=reserved_units+$3 WHERE organisation_id=$1 AND seller_id=$2',[...scope,units.toString()]);
}
