import {minChargeMinor} from '../domain/currency.ts';
import type {PoolClient} from 'pg';
import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
// Smallest charge the processors accept; credit is applied only down to this floor and the remainder stays available.
export const MIN_CHARGE_MINOR=50;
export function creditToApply(payableMinor:number,balanceMinor:bigint,currency?:string){
 if(!Number.isSafeInteger(payableMinor)||payableMinor<0)throw Error('invalid_amount');
 const room=BigInt(Math.max(0,payableMinor-(currency?minChargeMinor(currency):MIN_CHARGE_MINOR)));const use=balanceMinor<room?balanceMinor:room;return use>0n?use:0n;
}
// Credit operations for one customer and currency are serialised: preparing a checkout (which spends credit) and settling one (which makes the spending final) take this
// lock for the rest of their transaction, so neither can read a balance the other is about to change.
export async function lockCreditAccount(c:Pick<PoolClient,'query'>,org:string,seller:string,customer:string,currency:string){
 await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['credit:'+org+':'+seller+':'+customer+':'+currency]);
}
export async function creditBalance(c:Pick<PoolClient,'query'>,org:string,seller:string,customer:string,currency:string){
 const r=await c.query(`SELECT coalesce((SELECT sum(amount_minor) FROM customer_value_credits WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND currency=$4),0)
  - coalesce((SELECT sum(a.amount_minor) FROM customer_credit_applications a JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.id)=(a.organisation_id,a.seller_id,a.checkout_id) WHERE a.organisation_id=$1 AND a.seller_id=$2 AND a.customer_id=$3 AND a.currency=$4 AND (q.state='settled' OR (q.state='pending' AND q.expires_at>now()))),0) AS balance`,[org,seller,customer,currency]);
 return BigInt(r.rows[0].balance);
}
export async function issueCredit(c:Pick<PoolClient,'query'>,i:{org:string;seller:string;customer:string;currency:string;amountMinor:bigint;reason:string;subscription:string}){
 if(i.amountMinor<=0n)return;
 await c.query('INSERT INTO customer_value_credits(organisation_id,seller_id,id,customer_id,currency,amount_minor,reason,source_subscription_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[i.org,i.seller,randomUUID(),i.customer,i.currency,i.amountMinor.toString(),i.reason,i.subscription]);
}
// Lowers a payable amount by the customer's available credit (direct sellers only). Call inside the serialisable checkout
// transaction, then recordCreditApplication() once the checkout row exists.
export async function applyCredit(c:Pick<PoolClient,'query'>,org:string,seller:string,customer:string,currency:string,payableMinor:number){
 const direct=await c.query("SELECT 1 FROM sellers WHERE organisation_id=$1 AND id=$2 AND kind='admin'",[org,seller]);if(!direct.rowCount)return {amount:payableMinor,credited:0};
 await lockCreditAccount(c,org,seller,customer,currency);
 const use=creditToApply(payableMinor,await creditBalance(c,org,seller,customer,currency),currency);return {amount:payableMinor-Number(use),credited:Number(use)};
}
export async function recordCreditApplication(c:Pick<PoolClient,'query'>,org:string,seller:string,checkout:string,customer:string,currency:string,credited:number){
 if(credited>0)await c.query('INSERT INTO customer_credit_applications(organisation_id,seller_id,checkout_id,customer_id,currency,amount_minor) VALUES($1,$2,$3,$4,$5,$6)',[org,seller,checkout,customer,currency,credited]);
}
export async function customerCredits(org:string,seller:string,userId:string){
 const m=await pool.query("SELECT l.customer_id FROM customer_user_links l JOIN memberships mb USING(organisation_id,seller_id,user_id) WHERE l.organisation_id=$1 AND l.seller_id=$2 AND l.user_id=$3 AND mb.role='customer'",[org,seller,userId]);if(!m.rowCount)return [];
 const cur=await pool.query('SELECT DISTINCT currency FROM customer_value_credits WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3',[org,seller,m.rows[0].customer_id]);
 const out=[];for(const r of cur.rows){const b=await creditBalance(pool,org,seller,m.rows[0].customer_id,r.currency);if(b>0n)out.push({currency:String(r.currency),amountMinor:Number(b)});}return out;
}
