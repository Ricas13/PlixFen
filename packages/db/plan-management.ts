import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
export async function editablePlans(org:string,seller:string){
 const r=await pool.query(`SELECT DISTINCT ON(p.id) p.id,v.name,v.version FROM plans p JOIN plan_versions v ON (v.organisation_id,v.seller_id,v.plan_id)=(p.organisation_id,p.seller_id,p.id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND NOT p.archived ORDER BY p.id,v.version DESC`,[org,seller]);
 return r.rows.map(x=>({id:String(x.id),name:String(x.name),version:Number(x.version)}));
}
export async function archivePlan(s:Scope,id:string){
 const c=await pool.connect();try{await c.query('BEGIN');
 const actor=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[s.organisationId,s.sellerId,s.userId]);if(!actor.rowCount)throw Error('not_found');
 const r=await c.query('UPDATE plans SET archived=true WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND NOT archived RETURNING id',[s.organisationId,s.sellerId,id]);if(!r.rowCount)throw Error('not_found');
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'plan.archived',$4)",[s.organisationId,randomUUID(),s.userId,JSON.stringify({planId:id})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
