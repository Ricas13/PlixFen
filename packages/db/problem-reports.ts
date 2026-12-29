import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './connection.ts';
// Customers tell their seller about a problem; staff (administrator, reseller or support) answer. Each conversation belongs to one customer of one seller.
type Actor={organisationId:string;sellerId:string;userId:string};
export const TOPICS={playback:'Something will not play',quality:'Buffering or poor quality',missing:'A film or show is missing',sign_in:'I cannot sign in to the media app',payment:'A payment or my plan',other:'Something else'} as const;
export type Topic=keyof typeof TOPICS;
export const MAX_MESSAGE=2000,REPORTS_PER_DAY=5,MESSAGES_PER_DAY=30;
export type Report={id:string;topic:Topic;state:'open'|'answered'|'closed';created_at:Date;updated_at:Date;customer_id:string;customer:string;email:string;messages:{author:'customer'|'staff';message:string;created_at:Date}[]};
const clean=(m:string)=>{const t=m.replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,'').trim();if(!t||[...t].length>MAX_MESSAGE)throw Error('invalid_message');return t;};
async function tx<T>(fn:(c:PoolClient)=>Promise<T>){const c=await pool.connect();try{await c.query('BEGIN');const r=await fn(c);await c.query('COMMIT');return r;}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}}
async function customerId(c:Pick<PoolClient,'query'>,a:Actor){const r=await c.query("SELECT l.customer_id FROM customer_user_links l JOIN memberships m USING(organisation_id,seller_id,user_id) WHERE l.organisation_id=$1 AND l.seller_id=$2 AND l.user_id=$3 AND m.role='customer'",[a.organisationId,a.sellerId,a.userId]);if(!r.rowCount)throw Error('forbidden');return r.rows[0].customer_id as string;}
async function requireStaff(c:Pick<PoolClient,'query'>,a:Actor){if(!(await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller','support')",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');}
const add=(c:PoolClient,a:Actor,report:string,author:'customer'|'staff',message:string)=>c.query('INSERT INTO problem_messages(organisation_id,seller_id,id,report_id,author,user_id,message) VALUES($1,$2,$3,$4,$5,$6,$7)',[a.organisationId,a.sellerId,randomUUID(),report,author,a.userId,message]);
// Staff notices are generic on purpose: they may be forwarded to Discord or Telegram, so they never carry the customer's name or words.
const tellStaff=(c:PoolClient,a:Actor,key:string,message:string)=>c.query("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,kind,message,event_key) VALUES($1,$2,$3,'staff','report',$4,$5) ON CONFLICT DO NOTHING",[a.organisationId,a.sellerId,randomUUID(),message,key]);
// The customer row is locked first, so two quick submissions are counted one after the other and cannot both slip under the limit.
async function underLimit(c:PoolClient,a:Actor,customer:string){
 await c.query('SELECT 1 FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 FOR UPDATE',[a.organisationId,a.sellerId,customer]);
 const n=(await c.query("SELECT (SELECT count(*) FROM problem_reports WHERE organisation_id=$1 AND seller_id=$2 AND customer_id=$3 AND created_at>now()-interval '1 day')::int AS reports,(SELECT count(*) FROM problem_messages m JOIN problem_reports r ON (r.organisation_id,r.seller_id,r.id)=(m.organisation_id,m.seller_id,m.report_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND r.customer_id=$3 AND m.author='customer' AND m.created_at>now()-interval '1 day')::int AS messages",[a.organisationId,a.sellerId,customer])).rows[0];
 return n as {reports:number;messages:number};
}
export async function openReport(a:Actor,topic:string,message:string){
 if(!Object.hasOwn(TOPICS,topic))throw Error('invalid_message');const text=clean(message);
 return tx(async c=>{const customer=await customerId(c,a),n=await underLimit(c,a,customer);if(n.reports>=REPORTS_PER_DAY||n.messages>=MESSAGES_PER_DAY)throw Error('too_many_reports');
  const id=randomUUID();await c.query('INSERT INTO problem_reports(organisation_id,seller_id,id,customer_id,topic) VALUES($1,$2,$3,$4,$5)',[a.organisationId,a.sellerId,id,customer,topic]);await add(c,a,id,'customer',text);
  await tellStaff(c,a,'report:'+id,'A customer reported a problem. Open Problem reports to read it and reply.');return id;});
}
export async function customerReply(a:Actor,report:string,message:string){
 const text=clean(message);
 return tx(async c=>{const customer=await customerId(c,a),n=await underLimit(c,a,customer);if(n.messages>=MESSAGES_PER_DAY)throw Error('too_many_reports');
  const r=await c.query("UPDATE problem_reports SET state='open',closed_at=NULL,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND customer_id=$4 RETURNING id",[a.organisationId,a.sellerId,report,customer]);if(!r.rowCount)throw Error('report_not_found');
  await add(c,a,report,'customer',text);
  await tellStaff(c,a,'report:'+report+':'+n.messages+':'+Date.now(),'A customer wrote back about a problem. Open Problem reports to read it.');});
}
// The reply is saved and its email queued together, so a reply is never shown as sent without the email being on its way (or switched off by the customer).
export async function staffReply(a:Actor,report:string,message:string,smtp=Boolean(process.env.SMTP_HOST&&process.env.SMTP_FROM)){
 const text=clean(message);
 return tx(async c=>{await requireStaff(c,a);
  const r=await c.query("UPDATE problem_reports SET state='answered',closed_at=NULL,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 RETURNING customer_id",[a.organisationId,a.sellerId,report]);if(!r.rowCount)throw Error('report_not_found');
  await add(c,a,report,'staff',text);
  const out=await c.query("INSERT INTO inbox_notifications(organisation_id,seller_id,id,audience,customer_id,kind,message,event_key,email_text,email_state) SELECT $1,$2,$3::uuid,'customer',$4,'reply','You have a reply to the problem you reported. Open Help to read it.','reply:'||$3::uuid,$5,CASE WHEN ($6 OR EXISTS(SELECT 1 FROM seller_smtp m WHERE m.organisation_id=$1 AND m.seller_id=$2 AND m.enabled AND m.verified_at IS NOT NULL)) AND coalesce((SELECT p.email_enabled FROM notification_preferences p WHERE p.organisation_id=$1 AND p.seller_id=$2 AND p.customer_id=$4),true) THEN 'queued' ELSE 'none' END RETURNING email_state",[a.organisationId,a.sellerId,randomUUID(),r.rows[0].customer_id,'You have a reply to the problem you reported:\n\n'+text+'\n\nTo answer, sign in to your account and open Help. Replies to this email may not be read.',smtp]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'report.replied',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({reportId:report})]);
  return {emailed:out.rows[0].email_state==='queued'};});
}
export async function setReportClosed(a:Actor,report:string,closed:boolean){
 return tx(async c=>{await requireStaff(c,a);
  const r=await c.query("UPDATE problem_reports SET state=CASE WHEN $4 THEN 'closed' ELSE 'open' END,closed_at=CASE WHEN $4 THEN now() END,updated_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 RETURNING id",[a.organisationId,a.sellerId,report,closed]);if(!r.rowCount)throw Error('report_not_found');
  await c.query('INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,$4,$5)',[a.organisationId,randomUUID(),a.userId,closed?'report.closed':'report.reopened',JSON.stringify({reportId:report})]);});
}
const LIST=(where:string,order:string)=>"SELECT r.id,r.topic,r.state,r.created_at,r.updated_at,r.customer_id,c.display_name AS customer,c.email,(SELECT coalesce(json_agg(json_build_object('author',m.author,'message',m.message,'created_at',m.created_at) ORDER BY m.created_at,m.id),'[]') FROM problem_messages m WHERE (m.organisation_id,m.seller_id,m.report_id)=(r.organisation_id,r.seller_id,r.id)) AS messages FROM problem_reports r JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(r.organisation_id,r.seller_id,r.customer_id) WHERE r.organisation_id=$1 AND r.seller_id=$2 AND "+where+' ORDER BY '+order+' LIMIT 50';
export async function myReports(a:Actor):Promise<Report[]>{const id=await customerId(pool,a);return (await pool.query(LIST('r.customer_id=$3','r.updated_at DESC'),[a.organisationId,a.sellerId,id])).rows;}
export async function staffReports(a:Actor,view:'waiting'|'answered'|'closed'):Promise<Report[]>{await requireStaff(pool,a);const state=view==='waiting'?'open':view;return (await pool.query(LIST('r.state=$3',view==='waiting'?'r.updated_at':'r.updated_at DESC'),[a.organisationId,a.sellerId,state])).rows;}
export async function reportCounts(a:Actor){await requireStaff(pool,a);const r=(await pool.query("SELECT count(*) FILTER(WHERE state='open')::int AS waiting,count(*) FILTER(WHERE state='answered')::int AS answered,count(*) FILTER(WHERE state='closed')::int AS closed FROM problem_reports WHERE organisation_id=$1 AND seller_id=$2",[a.organisationId,a.sellerId])).rows[0];return r as {waiting:number;answered:number;closed:number};}
