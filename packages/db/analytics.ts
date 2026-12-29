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
 const act=await pool.query("SELECT to_char(d,'YYYY-MM-DD') AS d,count(DISTINCT s.customer_id)::int AS n FROM generate_series($3::date,(now() at time zone 'utc')::date,interval '1 day') d JOIN access_intervals i ON i.organisation_id=$1 AND i.seller_id=$2 AND i.starts_at<d+interval '1 day' AND i.ends_at>d JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.id)=(i.organisation_id,i.seller_id,i.subscription_id) GROUP BY d ORDER BY d",[org,seller,from]);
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

// ---- Growth analytics (one seller's own storefront; time frames 7d / 30d / 90d / 12m) ----
export const growthRanges={'7d':{n:7,unit:'day'},'30d':{n:30,unit:'day'},'90d':{n:13,unit:'week'},'12m':{n:12,unit:'month'}} as const;
export type GrowthRange=keyof typeof growthRanges;
export const isGrowthRange=(x:string):x is GrowthRange=>Object.hasOwn(growthRanges,x);
export type Bucket={start:Date;end:Date;label:string};
// Buckets end at the start of the next period so "end" is an exclusive bound; the last bucket ends tomorrow 00:00 UTC.
export function buckets(range:GrowthRange,now=new Date()):Bucket[]{
 const {n,unit}=growthRanges[range];const base=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),now.getUTCDate());const out:Bucket[]=[];
 for(let i=n-1;i>=0;i--){
  let start:Date,end:Date;
  if(unit==='day'){start=new Date(base-i*86400000);end=new Date(start.getTime()+86400000);}
  else if(unit==='week'){end=new Date(base+86400000-i*7*86400000);start=new Date(end.getTime()-7*86400000);}
  else{start=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i,1));end=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i+1,1));}
  const label=unit==='month'?start.toISOString().slice(0,7):start.toISOString().slice(5,10);out.push({start,end,label});
 }
 return out;
}
export type GrowthSeries={label:string;value:number}[];
export type Growth={range:GrowthRange;currency:string|null;/* no money came in during the time frame; the currency is from the stretch before it */currencyFromBefore:boolean;customers:GrowthSeries;paying:GrowthSeries;streams:GrowthSeries;sales:GrowthSeries;profit:GrowthSeries;revenue:GrowthSeries;topPlans:{name:string;sales:number}[];
 // Paying customers gained and lost in each bucket: compared with the moment the bucket began, so joined − left is exactly the change in "paying".
 joined:GrowthSeries;left:GrowthSeries;
 // What the totals are compared with: counts at the moment the time frame began, and money in the equally long stretch just before it.
 before:{customers:number;paying:number;streams:number;profit:number;revenue:number};totals:{joined:number;left:number;customers:number;paying:number;streams:number;sales:number;profit:number;revenue:number}};
export async function sellerGrowth(org:string,seller:string,range:GrowthRange,preferred?:string|null):Promise<Growth>{
 if(!isGrowthRange(range))throw Error('invalid_range');
 const bs=buckets(range);const ends=bs.map(b=>b.end),starts=bs.map(b=>b.start);const first=starts[0]!;
 const lab=bs.map(b=>b.label);const fill=(m:Map<number,number>):GrowthSeries=>bs.map((b,i)=>({label:b.label,value:m.get(i+1)??0}));
 const toMap=(rows:any[],k='n')=>new Map<number,number>(rows.map(r=>[Number(r.i),Number(r[k])]));
 // End-of-period snapshots, all buckets in one pass over the data (a naive bucket-by-row join expands to buckets x active rows and spills to disk).
 // Index 0 is the opening moment of the time frame; index i is the end of bucket i (or now, for the unfinished one).
 const now=new Date(),snap=[first,...bs.map(b=>b.end>now?now:b.end)];
 const ph=(i:number)=>'$'+(i+3)+'::timestamptz';
 const cust=await pool.query('SELECT '+snap.map((_,i)=>'count(*) FILTER (WHERE created_at<'+ph(i)+')::int AS c'+i).join(',')+' FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND created_at<'+ph(snap.length-1),[org,seller,...snap]);
 // Each subscription's paid periods are merged into one multirange, so overlapping renewals count once; a bucket is "paying" if its instant is inside.
 const live=await pool.query('SELECT '+snap.map((_,i)=>'count(DISTINCT s.customer_id) FILTER (WHERE m.r @> '+ph(i)+')::int AS n'+i+',coalesce(sum(v.streams) FILTER (WHERE m.r @> '+ph(i)+'),0)::int AS st'+i).join(',')+' FROM (SELECT p.subscription_id,range_agg(tstzrange(p.starts_at,p.ends_at,\'[)\')) AS r FROM value_intervals p WHERE p.organisation_id=$1 AND p.seller_id=$2 AND p.ends_at>$3::timestamptz GROUP BY p.subscription_id) m JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.id)=($1,$2,m.subscription_id) JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(s.organisation_id,s.seller_id,s.version_id)',[org,seller,...snap]);
 const row=(r:any,prefix:string)=>new Map<number,number>(snap.map((_,i)=>[i,Number(r?.[prefix+i]??0)]));
 const flow=await pool.query('SELECT '+bs.map((_,k)=>'count(*) FILTER (WHERE m.r @> '+ph(k+1)+' AND NOT m.r @> '+ph(k)+')::int AS j'+(k+1)+',count(*) FILTER (WHERE m.r @> '+ph(k)+' AND NOT m.r @> '+ph(k+1)+')::int AS l'+(k+1)).join(',')+' FROM (SELECT s.customer_id,range_agg(tstzrange(p.starts_at,p.ends_at,\'[)\')) AS r FROM value_intervals p JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.id)=($1,$2,p.subscription_id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND p.ends_at>$3::timestamptz GROUP BY s.customer_id) m',[org,seller,...snap]);
 // Plan sales = paid periods that started in each bucket; top plans over the whole range.
 const sales=await pool.query("SELECT b.i,count(p.id)::int AS n FROM unnest($3::timestamptz[],$4::timestamptz[]) WITH ORDINALITY b(s,e,i) JOIN value_intervals p ON p.organisation_id=$1 AND p.seller_id=$2 AND p.source<>'import' AND p.starts_at>=b.s AND p.starts_at<b.e GROUP BY b.i",[org,seller,starts,ends]);
 const top=await pool.query("SELECT v.name,count(p.id)::int AS sales FROM value_intervals p JOIN commercial_subscriptions s ON (s.organisation_id,s.seller_id,s.id)=(p.organisation_id,p.seller_id,p.subscription_id) JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(s.organisation_id,s.seller_id,s.version_id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND p.source<>'import' AND p.starts_at>=$3 GROUP BY v.name ORDER BY 2 DESC,1 LIMIT 5",[org,seller,first]);
 // Money, in the seller's main currency: payments received + wholesale sold - refunds - wholesale bought.
 // Money taken: processor payments plus payments recorded by hand (cash, bank transfer).
 // The stretch before the time frame is as long as the part of it that has already happened, so an unfinished day or month is compared fairly.
 const prevStart=new Date(first.getTime()-(now.getTime()-first.getTime())),mStarts=[...starts,prevStart],mEnds=[...ends,first],PREV=bs.length+1;
 const mainCurrency=async(since:Date)=>pool.query("SELECT currency FROM (SELECT currency,amount_minor FROM payment_transactions WHERE organisation_id=$1 AND seller_id=$2 AND settled_at>=$3 UNION ALL SELECT currency,amount_minor FROM manual_grants WHERE organisation_id=$1 AND seller_id=$2 AND kind='payment' AND voided_at IS NULL AND created_at>=$3) x GROUP BY currency ORDER BY sum(amount_minor) DESC LIMIT 1",[org,seller,since]);
 let cur=await mainCurrency(first);const currencyFromBefore=!cur.rowCount;if(currencyFromBefore)cur=await mainCurrency(prevStart); // nothing came in lately: still show what it fell from
 // Use the seller's chosen currency when they have taken payments in it; otherwise the one they earned most in.
 const prefHas=preferred?Number((await pool.query("SELECT (SELECT count(*) FROM payment_transactions WHERE organisation_id=$1 AND seller_id=$2 AND currency=$3 AND settled_at>=$4)+(SELECT count(*) FROM manual_grants WHERE organisation_id=$1 AND seller_id=$2 AND kind='payment' AND voided_at IS NULL AND currency=$3 AND created_at>=$4) AS n",[org,seller,preferred,currencyFromBefore?prevStart:first])).rows[0].n)>0:false;
 const currency:string|null=prefHas?preferred!:cur.rows[0]?.currency??null;
 const money=async(sql:string)=>currency?toMap((await pool.query(sql,[org,seller,mStarts,mEnds,currency])).rows,'m'):new Map<number,number>();
 const received=await money("SELECT b.i,coalesce(sum(t.amount_minor),0)::bigint AS m FROM unnest($3::timestamptz[],$4::timestamptz[]) WITH ORDINALITY b(s,e,i) JOIN payment_transactions t ON t.organisation_id=$1 AND t.seller_id=$2 AND t.currency=$5 AND t.settled_at>=b.s AND t.settled_at<b.e GROUP BY b.i");
 // A lost dispute is money taken back by the bank, so it counts against profit like a refund.
 const disputed=await money("SELECT b.i,coalesce(sum(d.amount_minor),0)::bigint AS m FROM unnest($3::timestamptz[],$4::timestamptz[]) WITH ORDINALITY b(s,e,i) JOIN payment_disputes d ON d.organisation_id=$1 AND d.seller_id=$2 AND d.state='lost' AND d.currency=$5 AND d.closed_at>=b.s AND d.closed_at<b.e GROUP BY b.i");
 const manualIn=await money("SELECT b.i,coalesce(sum(g.amount_minor),0)::bigint AS m FROM unnest($3::timestamptz[],$4::timestamptz[]) WITH ORDINALITY b(s,e,i) JOIN manual_grants g ON g.organisation_id=$1 AND g.seller_id=$2 AND g.kind='payment' AND g.voided_at IS NULL AND g.currency=$5 AND g.created_at>=b.s AND g.created_at<b.e GROUP BY b.i");
 const refunded=await money("SELECT b.i,coalesce(sum(r.refunded_minor),0)::bigint AS m FROM unnest($3::timestamptz[],$4::timestamptz[]) WITH ORDINALITY b(s,e,i) JOIN payment_refund_totals r ON r.organisation_id=$1 AND r.seller_id=$2 AND r.updated_at>=b.s AND r.updated_at<b.e JOIN payment_transactions t ON (t.organisation_id,t.seller_id,t.id)=(r.organisation_id,r.seller_id,r.payment_id) AND t.currency=$5 GROUP BY b.i");
 const wholesaleIn=await money("SELECT b.i,coalesce(sum(f.price_minor),0)::bigint AS m FROM unnest($3::timestamptz[],$4::timestamptz[]) WITH ORDINALITY b(s,e,i) JOIN reseller_funding_purchases f ON f.organisation_id=$1 AND f.merchant_seller_id=$2 AND f.state='settled' AND f.currency=$5 AND f.settled_at>=b.s AND f.settled_at<b.e GROUP BY b.i");
 const wholesaleOut=await money("SELECT b.i,coalesce(sum(f.price_minor),0)::bigint AS m FROM unnest($3::timestamptz[],$4::timestamptz[]) WITH ORDINALITY b(s,e,i) JOIN reseller_funding_purchases f ON f.organisation_id=$1 AND f.seller_id=$2 AND f.state='settled' AND f.currency=$5 AND f.settled_at>=b.s AND f.settled_at<b.e GROUP BY b.i");
 const revenueM=new Map<number,number>(),profitM=new Map<number,number>();
 mStarts.forEach((_,k)=>{const i=k+1,inc=(received.get(i)??0)+(manualIn.get(i)??0)+(wholesaleIn.get(i)??0);revenueM.set(i,inc);profitM.set(i,inc-(refunded.get(i)??0)-(disputed.get(i)??0)-(wholesaleOut.get(i)??0));});
 const opening=(r:any,prefix:string)=>row(r,prefix).get(0)??0;const joined=fill(row(flow.rows[0],'j')),left=fill(row(flow.rows[0],'l'));
 const customers=fill(row(cust.rows[0],'c')),paying=fill(row(live.rows[0],'n')),streams=fill(row(live.rows[0],'st')),salesS=fill(toMap(sales.rows)),profit=fill(profitM),revenue=fill(revenueM);
 const sum=(a:GrowthSeries)=>a.reduce((x,p)=>x+p.value,0);const lastOf=(a:GrowthSeries)=>a.at(-1)?.value??0;
 return {range,currency,currencyFromBefore:currencyFromBefore&&currency!==null,customers,paying,streams,sales:salesS,profit,revenue,joined,left,before:{customers:opening(cust.rows[0],'c'),paying:opening(live.rows[0],'n'),streams:opening(live.rows[0],'st'),profit:profitM.get(PREV)??0,revenue:revenueM.get(PREV)??0},topPlans:top.rows.map(r=>({name:String(r.name),sales:Number(r.sales)})),totals:{joined:sum(joined),left:sum(left),customers:lastOf(customers),paying:lastOf(paying),streams:lastOf(streams),sales:sum(salesS),profit:sum(profit),revenue:sum(revenue)}};
}
