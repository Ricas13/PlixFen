import {quoteWholesale} from '../domain/wholesale.ts';
import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {storefront,type PlanVersion,type MediaServer,type Grant,type Provider} from '../domain/catalogue.ts';
import type {PoolClient} from 'pg';
type Scope={organisationId:string;sellerId:string};
export async function catalogue(c:PoolClient,scope:Scope){
 const args=[scope.organisationId,scope.sellerId];
 const seller=await c.query('SELECT kind FROM sellers WHERE organisation_id=$1 AND id=$2',args);if(!seller.rowCount)return {plans:[],servers:[],grants:[],reseller:false,active:false};
 // A tenant suspended for platform nonpayment stops selling; existing customers keep their paid access.
 if((await c.query('SELECT 1 FROM organisations WHERE id=$1 AND billing_suspended_at IS NOT NULL',[scope.organisationId])).rowCount)return {plans:[],servers:[],grants:[],reseller:false,active:false};
 const reseller=seller.rows[0].kind==='reseller';
 const agreement=await c.query("SELECT mode FROM reseller_agreements WHERE organisation_id=$1 AND seller_id=$2 AND status='active' AND manual_suspended_at IS NULL AND (mode='credits' OR paid_through>now())",args);
 const rows=(await c.query(`SELECT v.*,ARRAY(SELECT server_id FROM plan_servers ps WHERE (ps.organisation_id,ps.seller_id,ps.version_id)=(v.organisation_id,v.seller_id,v.id)) AS server_ids,ARRAY(SELECT group_id FROM plan_libraries pl WHERE (pl.organisation_id,pl.seller_id,pl.version_id)=(v.organisation_id,v.seller_id,v.id)) AS library_groups FROM plan_versions v JOIN plans p ON (p.organisation_id,p.seller_id,p.id)=(v.organisation_id,v.seller_id,v.plan_id) WHERE v.organisation_id=$1 AND v.seller_id=$2 AND NOT p.archived AND NOT EXISTS (SELECT 1 FROM plan_versions later WHERE later.organisation_id=v.organisation_id AND later.seller_id=v.seller_id AND later.plan_id=v.plan_id AND later.version>v.version AND later.published_at IS NOT NULL)`,args)).rows;
 const plans:PlanVersion[]=rows.map(r=>({id:r.id,organisationId:r.organisation_id,sellerId:r.seller_id,name:r.name,provider:r.provider,priceMinor:Number(r.price_minor),currency:r.currency,durationDays:r.duration_days,billing:r.billing,streams:r.streams,libraryGroups:r.library_groups,serverIds:r.server_ids,published:Boolean(r.published_at)}));
 const ss=(await c.query("SELECT s.*,coalesce((SELECT jsonb_object_agg(m.group_id,m.external_library_id) FROM library_mappings m JOIN discovered_libraries d ON (d.organisation_id,d.server_id,d.external_id)=(m.organisation_id,m.server_id,m.external_library_id) AND d.present WHERE m.organisation_id=s.organisation_id AND m.server_id=s.id),'{}'::jsonb) AS mappings FROM media_servers s WHERE s.organisation_id=$1",[scope.organisationId])).rows;
 const servers:MediaServer[]=ss.map(r=>({id:r.id,organisationId:r.organisation_id,provider:r.provider,location:r.location,available:r.available&&Boolean(r.last_discovery_at)&&Date.now()-new Date(r.last_discovery_at).getTime()<86400000,streamLimitVerified:r.stream_limit_verified,libraryMappings:r.mappings}));
 const sg=(await c.query('SELECT server_id,max_streams FROM reseller_server_grants WHERE organisation_id=$1 AND seller_id=$2',args)).rows;
 const lg=(await c.query('SELECT group_id FROM reseller_library_grants WHERE organisation_id=$1 AND seller_id=$2',args)).rows;
 const grants:Grant[]=reseller?[{...scope,serverIds:sg.map(r=>r.server_id),maxStreams:sg.length?Math.min(...sg.map(r=>r.max_streams)):0,libraryGroups:lg.map(r=>r.group_id)}]:[];
 // Per-server ceilings are checked below rather than using the maximum across the estate.
 const rates=(await c.query("SELECT DISTINCT ON(server_id) id,server_id,pricing FROM wholesale_rate_versions WHERE organisation_id=$1 AND seller_id=$2 ORDER BY server_id,version DESC",args)).rows;
 return {plans,servers,grants,reseller,active:!reseller||Boolean(agreement.rowCount),serverGrants:sg,mode:agreement.rows[0]?.mode,rates};
}
export function build(scope:Scope,data:Awaited<ReturnType<typeof catalogue>>,only?:string,force=false){
 if(!data.active)return {};
 const result:ReturnType<typeof storefront>={};
 for(const p of data.plans){if(only&&p.id!==only)continue;
 const permitted=data.reseller?data.serverGrants?.filter(g=>g.max_streams>=p.streams).map(g=>g.server_id)??[]:p.serverIds;
 const grant=data.reseller?data.grants.map(g=>({...g,maxStreams:p.streams,serverIds:permitted})):data.grants;
 const eligiblePlan={...p,published:force||p.published,serverIds:p.serverIds.filter(id=>permitted.includes(id)).filter(id=>{
 if(data.mode!=='credits')return true;
 const rate=data.rates?.find(r=>r.server_id===id);if(!rate)return false;
 try{quoteWholesale(rate.pricing,p.streams,p.libraryGroups,p.durationDays);return true;}catch{return false;}
 })};
 const part=storefront(scope,[eligiblePlan],data.servers,grant,data.reseller);
 for(const [provider,items] of Object.entries(part)){(result[provider as Provider]??=[]).push(...items);}
 }
 return result;
}
export async function publishVersion(scope:Scope&{userId:string;role:string},versionId:string){
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
 const role=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role=$4 AND role IN ('admin','reseller')",[scope.organisationId,scope.sellerId,scope.userId,scope.role]);if(!role.rowCount)throw Error('not_found');
 const locked=await c.query("SELECT v.id FROM plan_versions v JOIN plans p ON (p.organisation_id,p.seller_id,p.id)=(v.organisation_id,v.seller_id,v.plan_id) WHERE v.organisation_id=$1 AND v.seller_id=$2 AND v.id=$3 AND NOT p.archived FOR UPDATE OF p,v",[scope.organisationId,scope.sellerId,versionId]);if(!locked.rowCount)throw Error('not_found');
 const data=await catalogue(c,scope);if(!data.active)throw Error('reseller_inactive');
 const plan=data.plans.find(p=>p.id===versionId);if(!plan)throw Error('not_found');
 if(!Object.keys(build(scope,data,versionId,true)).length)throw Error('no_eligible_server');
 await c.query('UPDATE plan_versions SET published_at=coalesce(published_at,now()) WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[scope.organisationId,scope.sellerId,versionId]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'plan.published',$4)",[scope.organisationId,randomUUID(),scope.userId,JSON.stringify({versionId})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function publicCatalogue(sellerId:string){
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const sellers=await c.query('SELECT organisation_id FROM sellers WHERE id=$1 LIMIT 2',[sellerId]);if(sellers.rowCount!==1){await c.query('COMMIT');return {};}
 const scope={organisationId:sellers.rows[0].organisation_id,sellerId};const data=await catalogue(c,scope);const result=build(scope,data);
 const names=new Map((await c.query('SELECT id,name FROM library_groups WHERE organisation_id=$1',[scope.organisationId])).rows.map(r=>[r.id,r.name]));
 for(const items of Object.values(result))for(const item of items)item.libraryGroups=item.libraryGroups.map(g=>names.get(g)??'Library');
 await c.query('COMMIT');return result;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
