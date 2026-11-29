import {pool} from './connection.ts';
export type Series={label:string;value:number}[];
const day=(d:Date)=>d.toISOString().slice(0,10);
function days(n:number){const out:string[]=[];const now=new Date();const base=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());for(let i=n-1;i>=0;i--)out.push(day(new Date(base-i*86400000)));return out;}
// Seller-scoped analytics for the signed-in administrator or reseller (their own storefront only).
export async function sellerAnalytics(org:string,seller:string,period=30){
 if(!Number.isInteger(period)||period<7||period>90)throw Error('invalid_period');
 const range=days(period);const from=range[0]!;
 const rev=await pool.query("SELECT to_char(date_trunc('day',settled_at at time zone 'utc'),'YYYY-MM-DD') AS d,currency,sum(amount_minor)::bigint AS minor FROM payment_transactions WHERE organisation_id=$1 AND seller_id=$2 AND settled_at>=$3::date GROUP BY 1,2",[org,seller,from]);
 const byCurrency=new Map<string,Map<string,number>>();for(const r of rev.rows){if(!byCurrency.has(r.currency))byCurrency.set(r.currency,new Map());byCurrency.get(r.currency)!.set(r.d,Number(r.minor));}
 const revenue=[...byCurrency.entries()].map(([currency,m])=>({currency,total:[...m.values()].reduce((a,b)=>a+b,0),points:range.map(d=>({label:d.slice(5),value:m.get(d)??0}))})).sort((a,b)=>b.total-a.total);
 // Active paying customers per day from immutable paid-value intervals (a customer counts once per day).
 const act=await pool.query("SELECT to_char(d,'YYYY-MM-DD') AS d,count(DISTINCT s.customer_id)::int AS n FROM generate_series($3::date,(now() at time zone 'utc')::date,interval '1 day') d JOIN paid_value_intervals i ON i.organisation_id=$1 AND i.seller_id=$2 AND i.starts_at<d+interval '1 day' AND i.ends_at>d JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.id)=(i.organisation_id,i.seller_id,i.subscription_id) GROUP BY d ORDER BY d",[org,seller,from]);
 const am=new Map<string,number>(act.rows.map(r=>[r.d,Number(r.n)]));
 const active=range.map(d=>({label:d.slice(5),value:am.get(d)??0}));
 return {period,revenue,active};
}
// Platform-wide (operators only): collected platform fees per month and total active paid customers per day.
export async function platformAnalytics(user:string,months=12,usageDays=60){
 const op=await pool.query('SELECT 1 FROM platform_operators WHERE user_id=$1',[user]);if(!op.rowCount)throw Error('forbidden');
 const rev=await pool.query("SELECT to_char(date_trunc('month',paid_at),'YYYY-MM') AS m,currency,sum(total_minor)::bigint AS minor FROM platform_invoices WHERE state='paid' AND paid_at>=date_trunc('month',now())-($1::int-1)*interval '1 month' GROUP BY 1,2",[months]);
 const months_:string[]=[];const n=new Date();for(let i=months-1;i>=0;i--){const d=new Date(Date.UTC(n.getUTCFullYear(),n.getUTCMonth()-i,1));months_.push(d.toISOString().slice(0,7));}
 const byC=new Map<string,Map<string,number>>();for(const r of rev.rows){if(!byC.has(r.currency))byC.set(r.currency,new Map());byC.get(r.currency)!.set(r.m,Number(r.minor));}
 const revenue=[...byC.entries()].map(([currency,m])=>({currency,total:[...m.values()].reduce((a,b)=>a+b,0),points:months_.map(k=>({label:k,value:m.get(k)??0}))})).sort((a,b)=>b.total-a.total);
 const range=days(usageDays);const u=await pool.query("SELECT to_char(day,'YYYY-MM-DD') AS d,sum(active_paid_customers)::int AS n FROM platform_usage_daily WHERE day>=$1::date GROUP BY day ORDER BY day",[range[0]]);
 const um=new Map<string,number>(u.rows.map(r=>[r.d,Number(r.n)]));
 return {revenue,usage:range.map(d=>({label:d.slice(5),value:um.get(d)??0}))};
}
