import {pool} from './connection.ts';
import {hit} from './rate-limit.ts';
import {major,csvHeader,csvRow,jsonRow,type Column,type Cell,type Range} from '../domain/export-format.ts';
// Data exports for administrators and resellers: always the signed-in seller's own records, streamed in key-ordered pages (constant memory),
// rate limited, and audited (exports contain personal data). Customers can export their own data separately (customerExport).
type Scope={organisationId:string;sellerId:string;userId:string;role:'admin'|'reseller'};
type Page={rows:Record<string,Cell>[];last:{ts:Date;id:string}|null};
export type Dataset={key:string;label:string;description:string;roles:readonly string[];columns:Column[];page:(s:Scope,r:Range,after:{ts:Date;id:string}|null,limit:number)=>Promise<Page>};
const rangeSql=(col:string,r:Range,args:unknown[],after:{ts:Date;id:string}|null,idCol:string)=>{
 const w:string[]=[];const a=(v:unknown)=>{args.push(v);return '$'+args.length;};
 if(r.from)w.push(col+'>='+a(r.from));if(r.to)w.push(col+'<'+a(r.to));if(after)w.push('('+col+','+idCol+')>('+a(after.ts)+'::timestamptz,'+a(after.id)+'::uuid)');
 return w.length?' AND '+w.join(' AND '):'';
};
const collect=(rows:any[],map:(r:any)=>Record<string,Cell>):Page=>({rows:rows.map(map),last:rows.length?{ts:rows.at(-1).ts as Date,id:rows.at(-1).kid as string}:null});
const t=(key:string,label:string,type:Column['type']='text'):Column=>({key,label,type});
export const datasets:Dataset[]=[
 {key:'transactions',label:'Transactions',description:'Every payment received: date, customer, plan, amount, refunds and net.',roles:['admin','reseller'],
  columns:[t('date','Date','date'),t('payment_id','Payment'),t('processor','Processor'),t('processor_payment_id','Processor reference'),t('customer_email','Customer email'),t('plan','Plan'),t('amount','Amount','money'),t('currency','Currency'),t('refunded','Refunded','money'),t('net','Net','money')],
  async page(s,r,after,limit){const args:unknown[]=[s.organisationId,s.sellerId];const w=rangeSql('t.settled_at',r,args,after,'t.id');
   const q=await pool.query(`SELECT t.settled_at AS ts,t.id AS kid,m.provider,t.external_payment_id,c.email,ci.name AS plan,t.amount_minor,t.currency,coalesce(rt.refunded_minor,0) AS refunded_minor FROM payment_transactions t LEFT JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(t.organisation_id,t.seller_id,t.merchant_id) LEFT JOIN checkout_intents ci ON (ci.organisation_id,ci.seller_id,ci.id)=(t.organisation_id,t.seller_id,t.checkout_id) LEFT JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(ci.organisation_id,ci.seller_id,ci.customer_id) LEFT JOIN payment_refund_totals rt ON (rt.organisation_id,rt.seller_id,rt.payment_id)=(t.organisation_id,t.seller_id,t.id) WHERE t.organisation_id=$1 AND t.seller_id=$2${w} ORDER BY t.settled_at,t.id LIMIT ${limit}`,args);
   return collect(q.rows,x=>({date:x.ts,payment_id:x.kid,processor:x.provider,processor_payment_id:x.external_payment_id,customer_email:x.email,plan:x.plan,amount:major(x.amount_minor),currency:x.currency,refunded:major(x.refunded_minor),net:major(Number(x.amount_minor)-Number(x.refunded_minor))}));}},
 {key:'customers',label:'Customers',description:'Your customer list with their current plan and when it ends.',roles:['admin','reseller'],
  columns:[t('created','Joined','date'),t('customer_id','Customer'),t('email','Email'),t('name','Name'),t('status','Status'),t('plan','Current plan'),t('plan_ends','Plan ends','date'),t('streams','Streams','number')],
  async page(s,r,after,limit){const args:unknown[]=[s.organisationId,s.sellerId];const w=rangeSql('c.created_at',r,args,after,'c.id');
   const q=await pool.query(`SELECT c.created_at AS ts,c.id AS kid,c.email,c.display_name,sub.name AS plan,sub.streams,sub.period_end,sub.state FROM customer_accounts c LEFT JOIN LATERAL (SELECT v.name,v.streams,s.period_end,s.state FROM commercial_subscriptions s JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(s.organisation_id,s.seller_id,s.version_id) WHERE (s.organisation_id,s.seller_id,s.customer_id)=(c.organisation_id,c.seller_id,c.id) AND s.state IN ('paid','trial','expired','cancelled') ORDER BY s.period_end DESC LIMIT 1) sub ON true WHERE c.organisation_id=$1 AND c.seller_id=$2${w} ORDER BY c.created_at,c.id LIMIT ${limit}`,args);
   return collect(q.rows,x=>({created:x.ts,customer_id:x.kid,email:x.email,name:x.display_name,status:!x.state?'no plan':(['paid','trial'].includes(x.state)&&new Date(x.period_end)>new Date())?'active':'ended',plan:x.plan,plan_ends:x.period_end,streams:x.streams===null||x.streams===undefined?null:Number(x.streams)}));}},
 {key:'subscriptions',label:'Subscriptions',description:'Every subscription: who, which plan, state, dates and price.',roles:['admin','reseller'],
  columns:[t('started','Started','date'),t('subscription_id','Subscription'),t('customer_email','Customer email'),t('plan','Plan'),t('state','State'),t('ends','Ends','date'),t('price','Price','money'),t('currency','Currency'),t('cancels_at_period_end','Cancels at period end','bool')],
  async page(s,r,after,limit){const args:unknown[]=[s.organisationId,s.sellerId];const w=rangeSql('s.period_start',r,args,after,'s.id');
   const q=await pool.query(`SELECT s.period_start AS ts,s.id AS kid,c.email,v.name AS plan,s.state,s.period_end,s.price_minor,s.currency,s.cancel_at_period_end FROM commercial_subscriptions s JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(s.organisation_id,s.seller_id,s.customer_id) JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(s.organisation_id,s.seller_id,s.version_id) WHERE s.organisation_id=$1 AND s.seller_id=$2${w} ORDER BY s.period_start,s.id LIMIT ${limit}`,args);
   return collect(q.rows,x=>({started:x.ts,subscription_id:x.kid,customer_email:x.email,plan:x.plan,state:x.state,ends:x.period_end,price:major(x.price_minor),currency:x.currency,cancels_at_period_end:x.cancel_at_period_end}));}},
 {key:'manual_access',label:'Manual access and payments',description:'Free access, cash and bank-transfer payments you recorded by hand, with notes and whether each was voided.',roles:['admin'],
  columns:[t('date','Date','date'),t('entry_id','Entry'),t('type','Type'),t('method','Method'),t('customer_email','Customer email'),t('days','Days','number'),t('ends','Access until','date'),t('amount','Amount','money'),t('currency','Currency'),t('note','Note'),t('voided','Voided','bool')],
  async page(s,r,after,limit){const args:unknown[]=[s.organisationId,s.sellerId];const w=rangeSql('g.created_at',r,args,after,'g.id');
   const q=await pool.query(`SELECT g.created_at AS ts,g.id AS kid,g.kind,g.method,c.email,g.days,g.ends_at,g.amount_minor,g.currency,g.note,g.voided_at FROM manual_grants g JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(g.organisation_id,g.seller_id,g.customer_id) WHERE g.organisation_id=$1 AND g.seller_id=$2${w} ORDER BY g.created_at,g.id LIMIT ${limit}`,args);
   return collect(q.rows,x=>({date:x.ts,entry_id:x.kid,type:x.kind,method:x.method,customer_email:x.email,days:Number(x.days),ends:x.ends_at,amount:major(x.amount_minor),currency:x.currency,note:x.note,voided:x.voided_at!==null}));}},
 {key:'payment_repairs',label:'Payments to check',description:'Payments that were accepted but looked unusual, and how each was resolved.',roles:['admin','reseller'],
  columns:[t('date','Date','date'),t('exception_id','Item'),t('type','Type'),t('processor','Processor'),t('processor_payment_id','Processor reference'),t('amount','Amount received','money'),t('expected','Expected','money'),t('currency','Currency'),t('state','State'),t('resolution','Resolution'),t('detail','Detail')],
  async page(s,r,after,limit){const args:unknown[]=[s.organisationId,s.sellerId];const w=rangeSql('e.created_at',r,args,after,'e.id');
   const q=await pool.query(`SELECT e.created_at AS ts,e.id AS kid,e.kind,e.provider,e.external_payment_id,e.amount_minor,e.expected_minor,e.currency,e.state,e.resolution,e.detail FROM payment_exceptions e WHERE e.organisation_id=$1 AND e.seller_id=$2${w} ORDER BY e.created_at,e.id LIMIT ${limit}`,args);
   return collect(q.rows,x=>({date:x.ts,exception_id:x.kid,type:x.kind,processor:x.provider,processor_payment_id:x.external_payment_id,amount:major(x.amount_minor),expected:major(x.expected_minor),currency:x.currency,state:x.state,resolution:x.resolution,detail:x.detail}));}},
 {key:'disputes',label:'Chargebacks',description:'Payment disputes raised by customers: amount, reason, outcome and dates.',roles:['admin','reseller'],
  columns:[t('opened','Opened','date'),t('dispute_id','Dispute'),t('processor','Processor'),t('processor_dispute_id','Processor reference'),t('state','State'),t('reason','Reason'),t('amount','Amount','money'),t('currency','Currency'),t('respond_by','Respond by','date'),t('closed','Closed','date')],
  async page(s,r,after,limit){const args:unknown[]=[s.organisationId,s.sellerId];const w=rangeSql('d.opened_at',r,args,after,'d.id');
   const q=await pool.query(`SELECT d.opened_at AS ts,d.id AS kid,d.provider,d.external_id,d.state,d.reason,d.amount_minor,d.currency,d.evidence_due_at,d.closed_at FROM payment_disputes d WHERE d.organisation_id=$1 AND d.seller_id=$2${w} ORDER BY d.opened_at,d.id LIMIT ${limit}`,args);
   return collect(q.rows,x=>({opened:x.ts,dispute_id:x.kid,processor:x.provider,processor_dispute_id:x.external_id,state:x.state,reason:x.reason,amount:major(x.amount_minor),currency:x.currency,respond_by:x.evidence_due_at,closed:x.closed_at}));}},
 {key:'wholesale',label:'Wholesale purchases',description:'Credit and membership purchases between you and your resellers or supplier.',roles:['admin','reseller'],
  columns:[t('date','Date','date'),t('purchase_id','Purchase'),t('direction','Direction'),t('kind','Kind'),t('units','Units','number'),t('price','Price','money'),t('currency','Currency')],
  async page(s,r,after,limit){const args:unknown[]=[s.organisationId,s.sellerId];const w=rangeSql('f.settled_at',r,args,after,'f.id');
   const q=await pool.query(`SELECT f.settled_at AS ts,f.id AS kid,CASE WHEN f.seller_id=$2 THEN 'bought' ELSE 'sold' END AS direction,f.kind,f.amount,f.price_minor,f.currency FROM reseller_funding_purchases f WHERE f.organisation_id=$1 AND f.state='settled' AND (f.seller_id=$2 OR f.merchant_seller_id=$2)${w} ORDER BY f.settled_at,f.id LIMIT ${limit}`,args);
   return collect(q.rows,x=>({date:x.ts,purchase_id:x.kid,direction:x.direction,kind:x.kind,units:Number(x.amount),price:major(x.price_minor),currency:x.currency}));}},
 {key:'activity',label:'Activity log',description:'Every page view and action by people in your workspace.',roles:['admin'],
  columns:[t('date','Date','date'),t('activity_id','Entry'),t('person','Person'),t('role','Role'),t('method','Method'),t('route','Route'),t('status','Status','number'),t('address','Address'),t('browser','Browser')],
  async page(s,r,after,limit){const args:unknown[]=[s.organisationId];const w=rangeSql('a.created_at',r,args,after,'a.id');
   const q=await pool.query(`SELECT a.created_at AS ts,a.id AS kid,u.email,a.role,a.method,a.route,a.status,a.address,a.user_agent FROM portal_activity a JOIN users u ON u.id=a.user_id WHERE a.organisation_id=$1${w} ORDER BY a.created_at,a.id LIMIT ${limit}`,args);
   return collect(q.rows,x=>({date:x.ts,activity_id:x.kid,person:x.email,role:x.role,method:x.method,route:x.route,status:Number(x.status),address:x.address,browser:x.user_agent}));}},
 {key:'audit',label:'Audit log',description:'Important changes: who did what and when.',roles:['admin'],
  columns:[t('date','Date','date'),t('event_id','Event'),t('person','Person'),t('action','Action'),t('details','Details')],
  async page(s,r,after,limit){const args:unknown[]=[s.organisationId];const w=rangeSql('a.created_at',r,args,after,'a.id');
   const q=await pool.query(`SELECT a.created_at AS ts,a.id AS kid,u.email,a.action,left(a.metadata::text,1000) AS metadata FROM audit_events a LEFT JOIN users u ON u.id=a.actor_id WHERE a.organisation_id=$1${w} ORDER BY a.created_at,a.id LIMIT ${limit}`,args);
   return collect(q.rows,x=>({date:x.ts,event_id:x.kid,person:x.email,action:x.action,details:x.metadata}));}},
];
export const datasetsFor=(role:string)=>datasets.filter(d=>d.roles.includes(role));
const MAX_ROWS=2_000_000,PAGE=2000;
export type Sink={write(chunk:string):Promise<void>};
export async function runExport(s:Scope,key:string,range:Range,format:'csv'|'json',sink:Sink,opts:{bom?:boolean}={}){
 const d=datasets.find(x=>x.key===key);if(!d||!d.roles.includes(s.role))throw Error('dataset_not_found');
 const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role=$4",[s.organisationId,s.sellerId,s.userId,s.role]);if(!m.rowCount)throw Error('forbidden');
 if((await hit('export:'+s.organisationId+':'+s.sellerId,3600))>20)throw Error('rate_limited');
 let n=0,after:{ts:Date;id:string}|null=null;
 if(format==='csv')await sink.write((opts.bom===false?'':'﻿')+csvHeader(d.columns));else await sink.write('[');
 for(;;){
  const p=await d.page(s,range,after,PAGE);if(!p.rows.length)break;
  let chunk='';for(const row of p.rows){chunk+=format==='csv'?csvRow(d.columns,row):(n>0?',':'')+jsonRow(d.columns,row)+'\n';n++;if(n>MAX_ROWS)throw Error('export_too_large');}
  await sink.write(chunk);after=p.last;if(p.rows.length<PAGE)break;
 }
 if(format==='json')await sink.write(']\n');
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,gen_random_uuid(),$2,'export.created',$3)",[s.organisationId,s.userId,JSON.stringify({dataset:key,format,rows:n,from:range.from?.toISOString().slice(0,10)??null,to:range.to?new Date(range.to.getTime()-86400000).toISOString().slice(0,10):null})]);
 return n;
}
// A customer's own data (portability): profile, subscriptions and payments. Never anyone else's.
export async function customerExport(org:string,seller:string,user:string){
 const me=(await pool.query("SELECT u.email,l.customer_id,c.display_name,c.created_at FROM users u JOIN customer_user_links l ON l.user_id=u.id AND l.organisation_id=$1 AND l.seller_id=$2 JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(l.organisation_id,l.seller_id,l.customer_id) JOIN memberships mm ON (mm.organisation_id,mm.seller_id,mm.user_id)=(l.organisation_id,l.seller_id,l.user_id) AND mm.role='customer' WHERE u.id=$3",[org,seller,user])).rows[0];
 if(!me)throw Error('forbidden');
 const subs=(await pool.query("SELECT s.id,v.name AS plan,s.state,s.period_start,s.period_end,s.price_minor,s.currency,s.cancel_at_period_end FROM commercial_subscriptions s JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.id)=(s.organisation_id,s.seller_id,s.version_id) WHERE s.organisation_id=$1 AND s.seller_id=$2 AND s.customer_id=$3 ORDER BY s.period_start",[org,seller,me.customer_id])).rows;
 const pays=(await pool.query("SELECT t.settled_at,t.amount_minor,t.currency,coalesce(rt.refunded_minor,0) AS refunded_minor,ci.name AS plan FROM payment_transactions t JOIN checkout_intents ci ON (ci.organisation_id,ci.seller_id,ci.id)=(t.organisation_id,t.seller_id,t.checkout_id) LEFT JOIN payment_refund_totals rt ON (rt.organisation_id,rt.seller_id,rt.payment_id)=(t.organisation_id,t.seller_id,t.id) WHERE ci.organisation_id=$1 AND ci.seller_id=$2 AND ci.customer_id=$3 ORDER BY t.settled_at",[org,seller,me.customer_id])).rows;
 const reports=(await pool.query("SELECT r.topic,r.state,r.created_at,(SELECT coalesce(json_agg(json_build_object('from',m.author,'message',m.message,'date',m.created_at) ORDER BY m.created_at),'[]') FROM problem_messages m WHERE (m.organisation_id,m.seller_id,m.report_id)=(r.organisation_id,r.seller_id,r.id)) AS messages FROM problem_reports r WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.customer_id=$3 ORDER BY r.created_at",[org,seller,me.customer_id])).rows;
 const refs=(await pool.query('SELECT created_at,state,referrer_days FROM referrals WHERE organisation_id=$1 AND seller_id=$2 AND referrer_id=$3 ORDER BY created_at',[org,seller,me.customer_id])).rows;
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,gen_random_uuid(),$2,'export.self',$3)",[org,user,JSON.stringify({subscriptions:subs.length,payments:pays.length})]);
 return {exported_at:new Date().toISOString(),account:{email:me.email,name:me.display_name,joined:me.created_at},subscriptions:subs.map(x=>({plan:x.plan,state:x.state,started:x.period_start,ends:x.period_end,price:major(x.price_minor),currency:x.currency,cancels_at_period_end:x.cancel_at_period_end})),payments:pays.map(x=>({date:x.settled_at,plan:x.plan,amount:major(x.amount_minor),currency:x.currency,refunded:major(x.refunded_minor)})),problem_reports:reports.map(x=>({topic:x.topic,state:x.state,opened:x.created_at,messages:x.messages})),friends_invited:refs.map(x=>({date:x.created_at,state:x.state,days:x.referrer_days}))};
}
