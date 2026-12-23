import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
// Short messages shown to customers when they sign in ("London server is down, back by 8pm"). A notice about a server written by the administrator reaches everyone
// with a plan on that server, including resellers' customers, because the outage affects them too. A notice for everyone stays with the writer's own customers.
type Actor={organisationId:string;sellerId:string;userId:string};
export const MAX_NOTICE=300,MAX_LIVE=10;
export type Notice={id:string;message:string;location:string|null;created_at:Date;ends_at:Date|null};
const LIVE='n.ended_at IS NULL AND (n.ends_at IS NULL OR n.ends_at>now())';
async function role(a:Actor){const r=await pool.query("SELECT role FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId]);if(!r.rowCount)throw Error('forbidden');return r.rows[0].role as 'admin'|'reseller';}
// The servers a seller may write about: all of them for the administrator, the ones they were given for a reseller.
export async function noticeServers(a:Actor){const kind=await role(a);return (await pool.query(kind==='admin'?'SELECT id,provider,location FROM media_servers WHERE organisation_id=$1 ORDER BY location':'SELECT s.id,s.provider,s.location FROM reseller_server_grants g JOIN media_servers s ON (s.organisation_id,s.id)=(g.organisation_id,g.server_id) WHERE g.organisation_id=$1 AND g.seller_id=$2 ORDER BY s.location',kind==='admin'?[a.organisationId]:[a.organisationId,a.sellerId])).rows as {id:string;provider:string;location:string}[];}
export async function addNotice(a:Actor,f:{message:string;server:string;hours:string}){
 const message=f.message.replace(/[\u0000-\u001f\u007f]+/g,' ').trim();if(!message||[...message].length>MAX_NOTICE)throw Error('invalid_notice');
 if(!/^\d{1,3}$/.test(f.hours)||Number(f.hours)>336)throw Error('invalid_notice');const hours=Number(f.hours);
 if(f.server&&!(await noticeServers(a)).some(s=>s.id===f.server))throw Error('forbidden');await role(a);
 const c=await pool.connect();try{await c.query('BEGIN');await c.query('SELECT 1 FROM sellers WHERE organisation_id=$1 AND id=$2 FOR UPDATE',[a.organisationId,a.sellerId]);
  if((await c.query('SELECT count(*)::int AS n FROM service_notices n WHERE n.organisation_id=$1 AND n.seller_id=$2 AND '+LIVE,[a.organisationId,a.sellerId])).rows[0].n>=MAX_LIVE)throw Error('too_many_notices');
  const id=randomUUID();await c.query('INSERT INTO service_notices(organisation_id,seller_id,id,server_id,message,created_by,ends_at) VALUES($1,$2,$3,$4,$5,$6,CASE WHEN $7::int>0 THEN now()+make_interval(hours=>$7::int) END)',[a.organisationId,a.sellerId,id,f.server||null,message,a.userId,hours]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'notice.added',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({noticeId:id,server:f.server||null,hours})]);
  await c.query('COMMIT');return id;}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export async function endNotice(a:Actor,id:string){await role(a);
 const r=await pool.query('UPDATE service_notices SET ended_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND ended_at IS NULL RETURNING id',[a.organisationId,a.sellerId,id]);if(!r.rowCount)throw Error('notice_not_found');
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'notice.ended',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({noticeId:id})]);}
const COLS='n.id,n.message,s.location,n.created_at,n.ends_at';const FROM=' FROM service_notices n LEFT JOIN media_servers s ON (s.organisation_id,s.id)=(n.organisation_id,n.server_id) ';
export async function sellerNotices(a:Actor){await role(a);
 const live=(await pool.query('SELECT '+COLS+FROM+'WHERE n.organisation_id=$1 AND n.seller_id=$2 AND '+LIVE+' ORDER BY n.created_at DESC',[a.organisationId,a.sellerId])).rows as Notice[];
 const past=(await pool.query('SELECT '+COLS+',coalesce(n.ended_at,n.ends_at) AS finished'+FROM+'WHERE n.organisation_id=$1 AND n.seller_id=$2 AND NOT('+LIVE+') ORDER BY n.created_at DESC LIMIT 20',[a.organisationId,a.sellerId])).rows as (Notice&{finished:Date})[];
 // A reseller also needs to know what the administrator is telling their customers.
 const fromAdmin=(await pool.query('SELECT '+COLS+FROM+"JOIN sellers o ON (o.organisation_id,o.id)=(n.organisation_id,n.seller_id) AND o.kind='admin' JOIN reseller_server_grants g ON g.organisation_id=n.organisation_id AND g.server_id=n.server_id AND g.seller_id=$2 WHERE n.organisation_id=$1 AND n.seller_id<>$2 AND "+LIVE+' ORDER BY n.created_at DESC',[a.organisationId,a.sellerId])).rows as Notice[];
 return {live,past,fromAdmin};}
export async function noticesForCustomer(a:Actor):Promise<Notice[]>{
 return (await pool.query('SELECT '+COLS+FROM+`JOIN sellers o ON (o.organisation_id,o.id)=(n.organisation_id,n.seller_id) JOIN customer_user_links l ON l.organisation_id=n.organisation_id AND l.seller_id=$2 AND l.user_id=$3
  WHERE n.organisation_id=$1 AND ${LIVE} AND (n.seller_id=$2 AND n.server_id IS NULL OR (n.seller_id=$2 OR o.kind='admin') AND EXISTS(SELECT 1 FROM commercial_subscriptions c WHERE c.organisation_id=$1 AND c.seller_id=$2 AND c.customer_id=l.customer_id AND c.server_id=n.server_id AND c.state IN ('paid','trial') AND c.period_end>now())) ORDER BY n.created_at DESC LIMIT 5`,[a.organisationId,a.sellerId,a.userId])).rows;}
