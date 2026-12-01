import {pool} from './connection.ts';
// Global search for the signed-in seller: customers, plans, resellers, servers, payments and expenses, always limited to their own seller records
// (and the organisation by row-level security). Plain case-insensitive substring match; wildcard characters in the query are matched literally.
export type Hit={kind:string;title:string;detail:string;href:string};
export type SearchResult={query:string;groups:{kind:string;hits:Hit[]}[];total:number};
export const escapeLike=(q:string)=>q.replace(/[\\%_]/g,m=>'\\'+m);
export const cleanQuery=(q:string)=>q.replace(/[\u0000-\u001f]/g,' ').trim().replace(/\s+/g,' ').slice(0,60);
const LIMIT=6;
export async function globalSearch(a:{organisationId:string;sellerId:string;role:'admin'|'reseller'},raw:string,pages:{href:string;label:string}[]=[]):Promise<SearchResult>{
 const query=cleanQuery(raw);if(query.length<2)return {query,groups:[],total:0};
 const like='%'+escapeLike(query)+'%',org=a.organisationId,seller=a.sellerId;const groups:SearchResult['groups']=[];const add=(kind:string,hits:Hit[])=>{if(hits.length)groups.push({kind,hits});};
 const low=query.toLowerCase();
 add('Pages',pages.filter(p=>p.label.toLowerCase().includes(low)).slice(0,LIMIT).map(p=>({kind:'Pages',title:p.label,detail:'Open page',href:p.href})));
 const cust=await pool.query("SELECT display_name,email FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND (email ILIKE $3 OR display_name ILIKE $3) ORDER BY display_name,id LIMIT $4",[org,seller,like,LIMIT]);
 add('Customers',cust.rows.map(r=>({kind:'Customers',title:r.display_name||r.email,detail:r.email,href:'/customers?q='+encodeURIComponent(r.email)})));
 const plans=await pool.query("SELECT DISTINCT ON (plan_id) name,provider,price_minor,currency FROM plan_versions WHERE organisation_id=$1 AND seller_id=$2 AND name ILIKE $3 ORDER BY plan_id,version DESC LIMIT $4",[org,seller,like,LIMIT]);
 add('Plans',plans.rows.map(r=>({kind:'Plans',title:r.name,detail:r.provider+' · '+(r.price_minor/100).toFixed(2)+' '+r.currency,href:'/plans'})));
 if(a.role==='admin'){
  const res=await pool.query("SELECT name FROM reseller_profiles WHERE organisation_id=$1 AND name ILIKE $2 ORDER BY name LIMIT $3",[org,like,LIMIT]);
  add('Resellers',res.rows.map(r=>({kind:'Resellers',title:r.name,detail:'Reseller',href:'/resellers'})));
  const srv=await pool.query("SELECT provider,location FROM media_servers WHERE organisation_id=$1 AND (location ILIKE $2 OR provider ILIKE $2) ORDER BY location LIMIT $3",[org,like,LIMIT]);
  add('Servers',srv.rows.map(r=>({kind:'Servers',title:r.location,detail:r.provider,href:'/servers'})));
 }
 const pay=await pool.query("SELECT external_payment_id,amount_minor,currency,settled_at FROM payment_transactions WHERE organisation_id=$1 AND seller_id=$2 AND external_payment_id ILIKE $3 ORDER BY settled_at DESC LIMIT $4",[org,seller,like,LIMIT]);
 add('Payments',pay.rows.map(r=>({kind:'Payments',title:r.external_payment_id,detail:(Number(r.amount_minor)/100).toFixed(2)+' '+r.currency+' · '+new Date(r.settled_at).toISOString().slice(0,10),href:'/payments'})));
 const exp=await pool.query("SELECT description,category,amount_minor,currency FROM expenses WHERE organisation_id=$1 AND seller_id=$2 AND voided_at IS NULL AND (description ILIKE $3 OR category ILIKE $3) ORDER BY incurred_on DESC LIMIT $4",[org,seller,like,LIMIT]);
 add('Expenses',exp.rows.map(r=>({kind:'Expenses',title:r.description||r.category,detail:(Number(r.amount_minor)/100).toFixed(2)+' '+r.currency,href:'/expenses'})));
 return {query,groups,total:groups.reduce((n,g)=>n+g.hits.length,0)};
}
