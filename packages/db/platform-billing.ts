import {isSupportedCurrency} from '../domain/currency.ts';
import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {billingPeriod,platformBill} from '../domain/platform-billing.ts';
import type {PoolClient} from 'pg';
async function operator(c:Pick<PoolClient,'query'>,id:string){if(!(await c.query('SELECT 1 FROM platform_operators WHERE user_id=$1',[id])).rowCount)throw Error('forbidden');}
export async function configurePlatformRate(user:string,org:string,start:string,currency:string,basis:string,base:number,perCustomer:number){
 const period=billingPeriod(start);if(!isSupportedCurrency(currency)||!['peak','daily_average'].includes(basis)||[base,perCustomer].some(n=>!Number.isSafeInteger(n)||n<0||n>100000000))throw Error('invalid_form');
 const c=await pool.connect();try{await c.query('BEGIN');await operator(c,user);const o=await c.query('SELECT id FROM organisations WHERE id=$1 FOR UPDATE',[org]);if(!o.rowCount)throw Error('invalid_form');
 // No automatic pricing, no retroactive edits to a configured period.
 const r=await c.query('INSERT INTO platform_billing_rates(organisation_id,period_start,period_end,currency,basis,base_minor,customer_minor,configured_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING period_start',[org,period.start,period.end,currency,basis,base,perCustomer,user]);if(!r.rowCount)throw Error('rate_locked');await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'platform.billing_rate_configured',$4)",[org,randomUUID(),user,JSON.stringify({periodStart:start,basis,currency})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function generateClosedPlatformStatements(){
 const c=await pool.connect();try{await c.query('BEGIN');
 const rates=await c.query("SELECT r.*,r.period_start::text AS start,r.period_end::text AS finish FROM platform_billing_rates r WHERE r.period_end<=(now() AT TIME ZONE 'UTC')::date AND NOT EXISTS(SELECT 1 FROM platform_billing_statements s WHERE (s.organisation_id,s.period_start)=(r.organisation_id,r.period_start)) ORDER BY r.period_end LIMIT 100 FOR UPDATE OF r SKIP LOCKED");
 let count=0;for(const r of rates.rows){const period=billingPeriod(r.start);const u=await c.query('SELECT active_paid_customers FROM platform_usage_daily WHERE organisation_id=$1 AND day>=$2::date AND day<$3::date ORDER BY day',[r.organisation_id,r.start,r.finish]);
 // Missing metering data is a blocker, not a zero-use day. The date PK
 // prevents duplicate days; complete coverage is needed for either basis.
 if(u.rowCount!==period.days)continue;const value=platformBill(u.rows.map(x=>Number(x.active_paid_customers)),BigInt(r.base_minor),BigInt(r.customer_minor),r.basis);
 const created=await c.query('INSERT INTO platform_billing_statements(organisation_id,period_start,id,period_end,currency,basis,base_minor,customer_minor,active_sum,active_peak,days,total_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id',[r.organisation_id,r.start,randomUUID(),r.finish,r.currency,r.basis,r.base_minor,r.customer_minor,value.sum.toString(),value.peak,value.days,value.total.toString()]);count+=created.rowCount??0;}
 await c.query('COMMIT');return count;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function publishPlatformStatement(user:string,org:string,id:string){const c=await pool.connect();try{await c.query('BEGIN');await operator(c,user);const r=await c.query("UPDATE platform_billing_statements SET state='published',published_at=now(),published_by=$3 WHERE organisation_id=$1 AND id=$2 AND state='draft' RETURNING id",[org,id,user]);if(!r.rowCount)throw Error('invalid_form');await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'platform.statement_published',$4)",[org,randomUUID(),user,JSON.stringify({statementId:id})]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
export async function platformBillingOverview(user:string){await operator(pool,user);const r=await pool.query("SELECT r.organisation_id,o.name,r.period_start::text AS start,r.period_end::text AS finish,r.currency,r.basis,r.base_minor,r.customer_minor,s.id,s.total_minor,s.state,(SELECT count(*) FROM platform_usage_daily d WHERE d.organisation_id=r.organisation_id AND d.day>=r.period_start AND d.day<r.period_end) AS samples FROM platform_billing_rates r JOIN organisations o ON o.id=r.organisation_id LEFT JOIN platform_billing_statements s USING(organisation_id,period_start) ORDER BY r.period_start DESC,o.name LIMIT 250");return r.rows;}
export async function tenantBilling(org:string,seller:string,user:string){const r=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[org,seller,user]);if(!r.rowCount)throw Error('forbidden');return (await pool.query("SELECT id,period_start::text AS start,period_end::text AS finish,currency,basis,base_minor,customer_minor,active_sum,active_peak,days,total_minor FROM platform_billing_statements WHERE organisation_id=$1 AND state='published' ORDER BY period_start DESC LIMIT 100",[org])).rows;}
