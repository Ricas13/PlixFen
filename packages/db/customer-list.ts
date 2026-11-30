import {pool} from './connection.ts';
// The customer list for staff, paged and filtered in the database so the cost does not grow with the number of customers (a seller can have 100,000+).
export const LIST_LIMIT=200;
export const escapeLike=(q:string)=>q.replace(/[\\%_]/g,m=>'\\'+m);
export type CustomerRow={id:string;display_name:string;email:string};
export async function customerCount(org:string,seller:string){return Number((await pool.query('SELECT count(*)::int AS n FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2',[org,seller])).rows[0].n);}
export async function customerList(org:string,seller:string,o:{needle?:string;ids?:string[]|null;limit?:number}={}):Promise<{rows:CustomerRow[];more:boolean}>{
 const limit=Math.min(o.limit??LIST_LIMIT,500),needle=(o.needle??'').trim().slice(0,60),like=needle?'%'+escapeLike(needle)+'%':null;
 const r=await pool.query("SELECT id,display_name,email FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND ($3::text IS NULL OR display_name ILIKE $3 OR email ILIKE $3) AND ($4::uuid[] IS NULL OR id=ANY($4::uuid[])) ORDER BY display_name,id LIMIT $5",[org,seller,like,o.ids??null,limit+1]);
 return {rows:r.rows.slice(0,limit),more:r.rows.length>limit};
}
// Access status for just the customers on screen.
export async function customerStatuses(org:string,seller:string,ids:string[]){
 if(!ids.length)return new Map<string,{until:Date|null;last:Date|null}>();
 const r=await pool.query("SELECT customer_id,max(period_end) FILTER (WHERE state IN ('paid','trial')) AS until,max(period_end) AS last FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=ANY($3::uuid[]) GROUP BY customer_id",[org,seller,ids]);
 return new Map(r.rows.map(x=>[x.customer_id as string,{until:x.until as Date|null,last:x.last as Date|null}]));
}
