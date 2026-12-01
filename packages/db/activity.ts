import {randomUUID} from 'node:crypto';
import {pool,withTenant} from './connection.ts';
export type ActivityEvent={impersonatorId?:string;organisationId:string;sellerId:string;userId:string;role:string;method:string;path:string;status:number;address?:string;userAgent?:string};
const uuid=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
// Identifiers are replaced so routes group together and nothing identifying leaks through the path.
export function normaliseRoute(path:string){return path.split('?')[0]!.replace(uuid,':id').replace(/\/\d{1,12}(?=\/|$)/g,'/:n').replace(/\/[A-Za-z0-9_-]{32,}(?=\/|$)/g,'/:token').slice(0,160)||'/';}
// Requests that would only produce noise (assets, health probes, the badge poll).
export const ignoredRoute=(path:string)=>/^\/(styles\.css|ui\.js|theme\.js|health|ready|metrics|favicon\.ico|inbox\/count)$/.test(path);
export async function recordActivity(e:ActivityEvent){
 if((e.method!=='GET'&&e.method!=='POST')||ignoredRoute(e.path.split('?')[0]!))return;
 await withTenant(e.organisationId,async()=>{
  await pool.query('INSERT INTO portal_activity(organisation_id,id,seller_id,user_id,role,method,route,status,address,user_agent,impersonator_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',[e.organisationId,randomUUID(),e.sellerId,e.userId,e.role,e.method,normaliseRoute(e.path),e.status,e.address?.slice(0,45)??null,(e.userAgent??'').replace(/[\u0000-\u001f]/g,' ').slice(0,160)||null,e.impersonatorId??null]);
  // Retention: occasionally prune this workspace's old rows (cheap, index-backed).
  if(Math.random()<0.01)await pool.query("DELETE FROM portal_activity WHERE organisation_id=$1 AND created_at<now()-make_interval(days=>$2)",[e.organisationId,Math.min(Math.max(Number(process.env.ACTIVITY_RETENTION_DAYS??90)||90,7),730)]);
 });
}
export type ActivityFilter={user?:string;route?:string;method?:string;errorsOnly?:boolean;before?:string};
const isUuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Administrators only, strictly their own workspace (also enforced by row-level security).
export async function searchActivity(org:string,seller:string,admin:string,f:ActivityFilter,limit=100){
 const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[org,seller,admin]);if(!m.rowCount)throw Error('forbidden');
 const where=['a.organisation_id=$1'],args:unknown[]=[org];const arg=(v:unknown)=>{args.push(v);return '$'+args.length;};
 if(f.user){if(!isUuid.test(f.user))throw Error('invalid_filter');where.push('a.user_id='+arg(f.user));}
 if(f.route){if(!/^[\/a-z0-9_:.-]{1,60}$/i.test(f.route))throw Error('invalid_filter');where.push('a.route LIKE '+arg(f.route.replace(/[%_\\]/g,x=>'\\'+x)+'%'));}
 if(f.method){if(f.method!=='GET'&&f.method!=='POST')throw Error('invalid_filter');where.push('a.method='+arg(f.method));}
 if(f.errorsOnly)where.push('a.status>=400');
 if(f.before){const d=new Date(f.before);if(Number.isNaN(d.getTime()))throw Error('invalid_filter');where.push('a.created_at<'+arg(d));}
 const r=await pool.query(`SELECT a.id,a.user_id,u.email,a.role,a.method,a.route,a.status,a.address,a.user_agent,a.created_at FROM portal_activity a JOIN users u ON u.id=a.user_id WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC LIMIT ${Math.min(Math.max(limit,1),200)}`,args);
 return r.rows;
}

export async function workspaceUsers(org:string){return (await pool.query('SELECT DISTINCT u.id,u.email FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.organisation_id=$1 ORDER BY u.email LIMIT 500',[org])).rows as {id:string;email:string}[];}
