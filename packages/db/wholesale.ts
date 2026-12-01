import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {mergeRule,normalizeRule,quoteWholesale} from '../domain/wholesale.ts';
export async function saveWholesaleRule(scope:{organisationId:string;userId:string},seller:string,server:string,input:unknown){
 const rule=normalizeRule(input),org=scope.organisationId;const c=await pool.connect();try{await c.query('BEGIN');
 const actor=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND user_id=$2 AND role='admin'",[org,scope.userId]);if(!actor.rowCount)throw Error('forbidden_resources');
 const agreement=await c.query("SELECT 1 FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 AND mode='credits' FOR UPDATE",[org,seller]);if(!agreement.rowCount)throw Error('forbidden_resources');
 const grant=await c.query('SELECT max_streams FROM reseller_server_grants WHERE organisation_id=$1 AND seller_id=$2 AND server_id=$3',[org,seller,server]);if(!grant.rowCount||(rule.mode==='fixed'?rule.streams:rule.includedStreams)>grant.rows[0].max_streams)throw Error('forbidden_resources');
 const groups=rule.mode==='fixed'?rule.libraryGroups:Object.keys(rule.libraryUnits);const libs=await c.query('SELECT group_id FROM reseller_library_grants WHERE organisation_id=$1 AND seller_id=$2',[org,seller]);if(!groups.every(g=>libs.rows.some(r=>r.group_id===g)))throw Error('forbidden_resources');
 const prior=await c.query('SELECT version,pricing FROM wholesale_rate_versions WHERE organisation_id=$1 AND seller_id=$2 AND server_id=$3 ORDER BY version DESC LIMIT 1',[org,seller,server]);
 const pricing=mergeRule(prior.rows[0]?.pricing??null,rule),id=randomUUID(),version=(prior.rows[0]?.version??0)+1;
 await c.query('INSERT INTO wholesale_rate_versions(organisation_id,seller_id,id,server_id,version,pricing) VALUES($1,$2,$3,$4,$5,$6)',[org,seller,id,server,version,JSON.stringify(pricing)]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'wholesale.rate_saved',$4)",[org,randomUUID(),scope.userId,JSON.stringify({sellerId:seller,serverId:server,rateVersionId:id})]);await c.query('COMMIT');return id;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function resellerRateSummary(org:string,seller:string){
 const r=await pool.query(`SELECT v.name,v.streams,v.duration_days,s.location,ARRAY(SELECT group_id FROM plan_libraries pl WHERE (pl.organisation_id,pl.seller_id,pl.version_id)=(v.organisation_id,v.seller_id,v.id)) AS groups,(SELECT pricing FROM wholesale_rate_versions w WHERE w.organisation_id=v.organisation_id AND w.seller_id=v.seller_id AND w.server_id=s.id ORDER BY version DESC LIMIT 1) AS pricing FROM plan_versions v JOIN plan_servers ps ON (ps.organisation_id,ps.seller_id,ps.version_id)=(v.organisation_id,v.seller_id,v.id) JOIN media_servers s ON (s.organisation_id,s.id)=(ps.organisation_id,ps.server_id) WHERE v.organisation_id=$1 AND v.seller_id=$2`,[org,seller]);
 return r.rows.map(row=>{let quote:string|null=null;try{quote=quoteWholesale(row.pricing,row.streams,row.groups,row.duration_days).toString();}catch{}return {name:row.name,location:row.location,quote};});
}
