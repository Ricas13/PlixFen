import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {parseAmount,parseDate,isCategory,type Category} from '../domain/expenses.ts';
import {isSupportedCurrency} from '../domain/currency.ts';
import {sellerGrowth,buckets,type GrowthRange,type GrowthSeries} from './analytics.ts';
import {auditUser} from './security-audit.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export type Expense={id:string;incurredOn:string;category:Category;description:string;amountMinor:number;currency:string;voidedAt:Date|null;createdAt:Date};
export async function addExpense(a:Actor,f:{date:string;category:string;description:string;amount:string;currency:string}){
 if(!isCategory(f.category)||!isSupportedCurrency(f.currency)||f.description.length>200)throw Error('invalid_form');
 const date=parseDate(f.date),minor=parseAmount(f.amount),id=randomUUID();
 await pool.query('INSERT INTO expenses(organisation_id,seller_id,id,incurred_on,category,description,amount_minor,currency,recorded_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',[a.organisationId,a.sellerId,id,date,f.category,f.description.trim(),minor,f.currency,a.userId]);
 await auditUser(a.userId,'expense.added',{category:f.category,currency:f.currency}).catch(()=>{});return id;
}
// Rows are kept for the record; a mistake is voided and drops out of every total.
export async function voidExpense(a:Actor,id:string){
 const r=await pool.query('UPDATE expenses SET voided_at=now(),voided_by=$4 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND voided_at IS NULL',[a.organisationId,a.sellerId,id,a.userId]);
 if(!r.rowCount)throw Error('expense_not_found');await auditUser(a.userId,'expense.voided').catch(()=>{});
}
export async function listExpenses(a:Actor,limit=100):Promise<Expense[]>{
 const r=await pool.query('SELECT id,incurred_on::text AS d,category,description,amount_minor,currency,voided_at,created_at FROM expenses WHERE organisation_id=$1 AND seller_id=$2 ORDER BY incurred_on DESC,created_at DESC,id LIMIT $3',[a.organisationId,a.sellerId,limit]);
 return r.rows.map(x=>({id:x.id,incurredOn:x.d,category:x.category,description:x.description,amountMinor:Number(x.amount_minor),currency:x.currency,voidedAt:x.voided_at,createdAt:x.created_at}));
}
export type Profit={range:GrowthRange;currency:string|null;income:GrowthSeries;costs:GrowthSeries;profit:GrowthSeries;totals:{income:number;costs:number;profit:number;margin:number|null};byCategory:{category:string;amount:number}[];otherCurrencies:{currency:string;amount:number}[]};
// True profit = income after refunds and wholesale (as on the Growth page) minus recorded expenses, in one currency. Expenses in other currencies are listed, never converted.
export async function profitAfterCosts(a:Actor,range:GrowthRange,preferred?:string|null):Promise<Profit>{
 const g=await sellerGrowth(a.organisationId,a.sellerId,range,preferred),earnedIn=g.currencyFromBefore?null:g.currency;
 const exp=await pool.query('SELECT incurred_on::text AS d,category,currency,amount_minor FROM expenses WHERE organisation_id=$1 AND seller_id=$2 AND voided_at IS NULL AND incurred_on>=$3::date AND incurred_on<$4::date',[a.organisationId,a.sellerId,buckets(range)[0]!.start,buckets(range).at(-1)!.end]);
 // A seller who has recorded costs but has no sales yet still gets a currency to show them in: their chosen one, else the most recent expense's.
 const currency=earnedIn??preferred??exp.rows[0]?.currency??null;
 const bs=buckets(range),costs=bs.map(()=>0),cats=new Map<string,number>(),others=new Map<string,number>();
 for(const r of exp.rows){const amt=Number(r.amount_minor);if(r.currency!==currency){others.set(r.currency,(others.get(r.currency)??0)+amt);continue;}
  const t=Date.parse(r.d+'T00:00:00Z'),i=bs.findIndex(b=>t>=b.start.getTime()&&t<b.end.getTime());if(i<0)continue;costs[i]!+=amt;cats.set(r.category,(cats.get(r.category)??0)+amt);}
 const income=g.profit.map(p=>({label:p.label,value:p.value})),c:GrowthSeries=bs.map((b,i)=>({label:b.label,value:costs[i]!})),profit=income.map((p,i)=>({label:p.label,value:earnedIn===currency?p.value-costs[i]!:-costs[i]!}));
 const inc=earnedIn===currency?g.totals.profit:0,cost=costs.reduce((x,y)=>x+y,0),gross=earnedIn===currency?g.totals.revenue:0;
 return {range,currency,income:earnedIn===currency?income:income.map(p=>({label:p.label,value:0})),costs:c,profit,totals:{income:inc,costs:cost,profit:inc-cost,margin:gross>0?Math.round((inc-cost)/gross*1000)/10:null},byCategory:[...cats].map(([category,amount])=>({category,amount})).sort((x,y)=>y.amount-x.amount),otherCurrencies:[...others].map(([currency,amount])=>({currency,amount}))};
}
