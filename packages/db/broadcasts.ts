import {randomUUID} from 'node:crypto';import {pool,withSystem} from './connection.ts';
import {sendForSeller,sellerHasOwnEmail,type Mailer} from './seller-email.ts';
import type {Lookup} from '../domain/network.ts';
import {validateMessage,isSegment,render,footer,unsubscribeToken,readUnsubscribeToken,MAX_RECIPIENTS,MAX_PER_DAY,MAX_TEMPLATES,type Segment} from '../domain/broadcast.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const key=()=>process.env.AUTH_ENCRYPTION_KEY??'';
async function manager(a:Actor){if(!(await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');}
const audit=(org:string,actor:string|null,action:string,meta:Record<string,unknown>)=>pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,$4,$5)",[org,randomUUID(),actor,action,JSON.stringify(meta)]);
// Who a segment means. Erased people, people who opted out and people who turned e-mail off are never included.
const ACTIVE="EXISTS(SELECT 1 FROM commercial_subscriptions s WHERE s.organisation_id=c.organisation_id AND s.seller_id=c.seller_id AND s.customer_id=c.id AND s.state IN ('paid','trial') AND s.period_end>now())";
const ANY="EXISTS(SELECT 1 FROM commercial_subscriptions s WHERE s.organisation_id=c.organisation_id AND s.seller_id=c.seller_id AND s.customer_id=c.id AND s.state IN ('paid','trial','expired'))";
const SEGMENT_SQL:Record<Segment,string>={all:'true',active:ACTIVE,lapsed:'('+ANY+' AND NOT '+ACTIVE+')',never:'NOT '+ANY};
const audienceSql=(seg:Segment)=>`FROM customer_accounts c WHERE c.organisation_id=$1 AND c.seller_id=$2 AND c.email NOT LIKE '%@deleted.invalid' AND `+SEGMENT_SQL[seg]+` AND NOT EXISTS(SELECT 1 FROM email_optouts o WHERE o.organisation_id=c.organisation_id AND o.seller_id=c.seller_id AND o.email=lower(c.email)) AND NOT EXISTS(SELECT 1 FROM notification_preferences n WHERE n.organisation_id=c.organisation_id AND n.seller_id=c.seller_id AND n.customer_id=c.id AND n.email_enabled=false)`;
export async function audienceSize(a:Actor,segment:string){await manager(a);if(!isSegment(segment))throw Error('invalid_message');return (await pool.query('SELECT count(*)::int AS n '+audienceSql(segment),[a.organisationId,a.sellerId])).rows[0].n as number;}
export async function canBroadcast(a:Actor){await manager(a);return sellerHasOwnEmail(a.organisationId,a.sellerId);}
// ---- templates
export async function listTemplates(a:Actor){await manager(a);return (await pool.query('SELECT id,name,subject,body FROM email_templates WHERE organisation_id=$1 AND seller_id=$2 ORDER BY name',[a.organisationId,a.sellerId])).rows;}
export async function saveTemplate(a:Actor,name:string,msg:{subject:string;body:string}){
 await manager(a);const n=String(name).trim();if(!n||n.length>60||/[\x00-\x1f\x7f<>]/.test(n))throw Error('invalid_message');const m=validateMessage(msg);
 if((await pool.query('SELECT count(*)::int AS n FROM email_templates WHERE organisation_id=$1 AND seller_id=$2 AND name<>$3',[a.organisationId,a.sellerId,n])).rows[0].n>=MAX_TEMPLATES)throw Error('too_many_templates');
 await pool.query('INSERT INTO email_templates(organisation_id,seller_id,id,name,subject,body) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(organisation_id,seller_id,name) DO UPDATE SET subject=excluded.subject,body=excluded.body',[a.organisationId,a.sellerId,randomUUID(),n,m.subject,m.body]);
}
export async function deleteTemplate(a:Actor,id:string){await manager(a);await pool.query('DELETE FROM email_templates WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[a.organisationId,a.sellerId,id]);}
// ---- sending
export async function startBroadcast(a:Actor,input:{subject:string;body:string;segment:string}){
 await manager(a);if(!isSegment(input.segment))throw Error('invalid_message');const m=validateMessage(input);
 if(!await sellerHasOwnEmail(a.organisationId,a.sellerId))throw Error('own_email_required');
 const c=await pool.connect();try{await c.query('BEGIN');
  await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['broadcast:'+a.organisationId+a.sellerId]);
  if((await c.query("SELECT count(*)::int AS n FROM broadcasts WHERE organisation_id=$1 AND seller_id=$2 AND created_at>now()-interval '1 day'",[a.organisationId,a.sellerId])).rows[0].n>=MAX_PER_DAY)throw Error('rate_limited');
  if((await c.query("SELECT 1 FROM broadcasts WHERE organisation_id=$1 AND seller_id=$2 AND state='sending'",[a.organisationId,a.sellerId])).rowCount)throw Error('already_sending');
  const n=(await c.query('SELECT count(*)::int AS n '+audienceSql(input.segment as Segment),[a.organisationId,a.sellerId])).rows[0].n as number;
  if(n===0)throw Error('nobody_to_send_to');if(n>MAX_RECIPIENTS)throw Error('too_many_recipients');
  const id=randomUUID();await c.query('INSERT INTO broadcasts(organisation_id,seller_id,id,subject,body,segment,created_by) VALUES($1,$2,$3,$4,$5,$6,$7)',[a.organisationId,a.sellerId,id,m.subject,m.body,input.segment,a.userId]);
  await c.query('INSERT INTO broadcast_recipients(organisation_id,seller_id,broadcast_id,customer_id,email,name) SELECT c.organisation_id,c.seller_id,$3,c.id,lower(c.email),left(c.display_name,100) '+audienceSql(input.segment as Segment),[a.organisationId,a.sellerId,id]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'broadcast.started',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({broadcastId:id,segment:input.segment,recipients:n})]);
  await c.query('COMMIT');return {id,recipients:n};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function cancelBroadcast(a:Actor,id:string){
 await manager(a);const r=await pool.query("UPDATE broadcasts SET state='cancelled',finished_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='sending' RETURNING 1",[a.organisationId,a.sellerId,id]);
 if(r.rowCount){await pool.query("UPDATE broadcast_recipients SET state='skipped' WHERE organisation_id=$1 AND seller_id=$2 AND broadcast_id=$3 AND state IN ('pending','sending')",[a.organisationId,a.sellerId,id]);await audit(a.organisationId,a.userId,'broadcast.cancelled',{broadcastId:id});}
}
export async function listBroadcasts(a:Actor){await manager(a);return (await pool.query(`SELECT b.id,b.subject,b.segment,b.state,b.created_at,count(*) FILTER(WHERE r.state='sent')::int AS sent,count(*) FILTER(WHERE r.state='failed')::int AS failed,count(*) FILTER(WHERE r.state IN ('pending','sending'))::int AS waiting,count(*) FILTER(WHERE r.state='skipped')::int AS skipped FROM broadcasts b LEFT JOIN broadcast_recipients r ON (r.organisation_id,r.seller_id,r.broadcast_id)=(b.organisation_id,b.seller_id,b.id) WHERE b.organisation_id=$1 AND b.seller_id=$2 GROUP BY b.organisation_id,b.seller_id,b.id ORDER BY b.created_at DESC LIMIT 20`,[a.organisationId,a.sellerId])).rows;}
// ---- worker: a few messages per tick per run, so a big list never floods the seller's mail server
const noPlatform=async()=>{throw Error('own_email_required');};
export async function processBroadcasts(deps:{mailer?:Mailer;lookup?:Lookup;batch?:number;deadlineMs?:number;sellerBudgetMs?:number}={}){
 await pool.query("UPDATE broadcast_recipients SET state='pending',lease_until=NULL WHERE state='sending' AND lease_until<=now()");
 const rows=(await pool.query("WITH due AS(SELECT r.organisation_id,r.seller_id,r.broadcast_id,r.customer_id FROM broadcast_recipients r JOIN broadcasts b ON (b.organisation_id,b.seller_id,b.id)=(r.organisation_id,r.seller_id,r.broadcast_id) WHERE r.state='pending' AND b.state='sending' ORDER BY b.created_at,r.customer_id LIMIT $1 FOR UPDATE OF r SKIP LOCKED) UPDATE broadcast_recipients r SET state='sending',lease_until=now()+interval '2 minutes' FROM due WHERE (r.organisation_id,r.seller_id,r.broadcast_id,r.customer_id)=(due.organisation_id,due.seller_id,due.broadcast_id,due.customer_id) RETURNING r.*",[deps.batch??20])).rows;
 // Each seller's mail goes out through their own server: sellers are handled side by side, one message at a time each, and a seller whose server is slow gives the rest of their
 // messages back for the next pass instead of holding everyone up.
 const bySeller=new Map<string,any[]>();for(const r of rows){const k=r.organisation_id+r.seller_id;bySeller.set(k,[...(bySeller.get(k)??[]),r]);}
 await Promise.all([...bySeller.values()].map(async mine=>{const until=Date.now()+(deps.sellerBudgetMs??30000);for(const r of mine){let state='failed',error:string|null='send_failed';
  if(Date.now()>until){await pool.query("UPDATE broadcast_recipients SET state='pending',lease_until=NULL WHERE organisation_id=$1 AND seller_id=$2 AND broadcast_id=$3 AND customer_id=$4 AND state='sending'",[r.organisation_id,r.seller_id,r.broadcast_id,r.customer_id]);continue;}
  try{
   const b=(await pool.query('SELECT subject,body FROM broadcasts WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[r.organisation_id,r.seller_id,r.broadcast_id])).rows[0];
   const out=(await pool.query('SELECT 1 FROM email_optouts WHERE organisation_id=$1 AND seller_id=$2 AND email=$3',[r.organisation_id,r.seller_id,r.email])).rowCount;
   const seller=(await pool.query('SELECT coalesce(b.display_name,o.name) AS name FROM organisations o LEFT JOIN seller_branding b ON b.organisation_id=o.id AND b.seller_id=$2 WHERE o.id=$1',[r.organisation_id,r.seller_id])).rows[0]?.name??'';
   if(out){state='skipped';error=null;}
   else{const base=(process.env.PUBLIC_ORIGIN??'').replace(/\/$/,'');const url=(base||'http://localhost:3000')+'/unsubscribe?t='+unsubscribeToken(key(),r.organisation_id,r.seller_id,r.email);
    await sendForSeller(r.organisation_id,r.seller_id,r.email,render(b.subject,{name:r.name}),render(b.body,{name:r.name})+footer(String(seller),url),noPlatform,{mailer:deps.mailer,lookup:deps.lookup,deadlineMs:deps.deadlineMs,headers:{'List-Unsubscribe':'<'+url+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}});state='sent';error=null;}
  }catch(e){error=e instanceof Error&&e.message==='own_email_required'?'own_email_required':'send_failed';}
  await pool.query("UPDATE broadcast_recipients SET state=$5,error=$6,lease_until=NULL,sent_at=CASE WHEN $5='sent' THEN now() ELSE NULL END WHERE organisation_id=$1 AND seller_id=$2 AND broadcast_id=$3 AND customer_id=$4 AND state='sending'",[r.organisation_id,r.seller_id,r.broadcast_id,r.customer_id,state,error]);}}));
 await pool.query("UPDATE broadcasts b SET state='done',finished_at=now() WHERE state='sending' AND NOT EXISTS(SELECT 1 FROM broadcast_recipients r WHERE (r.organisation_id,r.seller_id,r.broadcast_id)=(b.organisation_id,b.seller_id,b.id) AND r.state IN ('pending','sending'))");
 return rows.length;
}
// ---- opt-out: public, proven by a signed link
export async function unsubscribe(token:string){
 const t=readUnsubscribeToken(key(),token);if(!t)throw Error('invalid_link');
 await withSystem(()=>pool.query('INSERT INTO email_optouts(organisation_id,seller_id,email) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[t.org,t.seller,t.email]));
 return t;
}
