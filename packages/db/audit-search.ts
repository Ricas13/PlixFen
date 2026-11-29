import {pool} from './connection.ts';
export type AuditFilter={action?:string;actor?:string;from?:string;to?:string;before?:string;securityOnly?:boolean;organisationId?:string};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// Actions considered security-relevant for the "security events" view.
export const securityActionPattern='^(mfa\\.|auth\\.|password\\.|platform\\.(tax|tenant|invoice)|merchant\\.|storefront\\.registration|customer\\.(registered|joined)|reconciliation\\.|wholesale\\.refund|session\\.)';
function build(f:AuditFilter,scopeOrg:string|null){
 const where:string[]=[],args:unknown[]=[];const arg=(v:unknown)=>{args.push(v);return '$'+args.length;};
 if(scopeOrg)where.push('a.organisation_id='+arg(scopeOrg));else if(f.organisationId){if(!uuid.test(f.organisationId))throw Error('invalid_filter');where.push('a.organisation_id='+arg(f.organisationId));}
 if(f.action){if(!/^[a-z0-9_.]{1,60}$/.test(f.action))throw Error('invalid_filter');where.push("a.action LIKE "+arg(f.action.replace(/[%_\\]/g,m=>'\\'+m)+'%'));}
 if(f.actor){if(!uuid.test(f.actor))throw Error('invalid_filter');where.push('a.actor_id='+arg(f.actor));}
 if(f.from){const d=new Date(f.from);if(Number.isNaN(d.getTime()))throw Error('invalid_filter');where.push('a.created_at>='+arg(d));}
 if(f.to){const d=new Date(f.to);if(Number.isNaN(d.getTime()))throw Error('invalid_filter');where.push('a.created_at<'+arg(d));}
 if(f.before){const d=new Date(f.before);if(Number.isNaN(d.getTime()))throw Error('invalid_filter');where.push('a.created_at<'+arg(d));}
 if(f.securityOnly)where.push('a.action ~ '+arg(securityActionPattern));
 return {sql:where.length?'WHERE '+where.join(' AND '):'',args};
}
const cols="a.organisation_id,a.id,a.actor_id,a.action,left(a.metadata::text,500) AS metadata,a.created_at";
// Tenant administrators: strictly their own organisation (also enforced by row-level security).
export async function searchTenantAudit(org:string,seller:string,user:string,f:AuditFilter,limit=100){
 const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[org,seller,user]);if(!m.rowCount)throw Error('forbidden');
 const b=build({...f,organisationId:undefined},org);return (await pool.query(`SELECT ${cols} FROM audit_events a ${b.sql} ORDER BY a.created_at DESC LIMIT ${Math.min(Math.max(limit,1),200)}`,b.args)).rows;
}
// Platform operators: across tenants, optionally narrowed to one.
export async function searchPlatformAudit(user:string,f:AuditFilter,limit=100){
 const op=await pool.query('SELECT 1 FROM platform_operators WHERE user_id=$1',[user]);if(!op.rowCount)throw Error('forbidden');
 const b=build(f,null);return (await pool.query(`SELECT ${cols},o.name AS organisation_name FROM audit_events a JOIN organisations o ON o.id=a.organisation_id ${b.sql} ORDER BY a.created_at DESC LIMIT ${Math.min(Math.max(limit,1),200)}`,b.args)).rows;
}
