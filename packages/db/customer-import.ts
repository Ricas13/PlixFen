import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {catalogue,build} from './storefront.ts';
import {requireCapacity} from './capacity.ts';
import {parseCustomerCsv,summarise,type ImportRow,type ParsedImport} from '../domain/customer-import.ts';
import {daysUntil} from '../domain/manual-access.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export type Preview={parsed:ParsedImport;rows:(ImportRow&{exists:boolean})[];counts:ReturnType<typeof summarise>&{existing:number;toCreate:number}};
const requireAdmin=async(c:{query:Function},a:Actor)=>{if(!(await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role='admin'",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');};
// A dry run: what would happen to each row, without changing anything.
export async function previewImport(a:Actor,text:string):Promise<Preview>{
 await requireAdmin(pool,a);const parsed=parseCustomerCsv(text);
 const emails=parsed.rows.filter(r=>!r.error).map(r=>r.email);
 const have=new Set((await pool.query('SELECT lower(email) AS e FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2 AND lower(email)=ANY($3::text[])',[a.organisationId,a.sellerId,emails])).rows.map(r=>r.e as string));
 const rows=parsed.rows.map(r=>({...r,exists:!r.error&&have.has(r.email)}));const base=summarise(parsed.rows);
 return {parsed,rows,counts:{...base,existing:rows.filter(r=>r.exists).length,toCreate:rows.filter(r=>!r.error&&!r.exists).length}};
}
export type ImportResult={created:number;skippedExisting:number;withAccess:number;withoutAccess:number;skippedInvalid:number};
// Runs the import. The file is parsed again here, so nothing the browser sends is trusted. All or nothing: if the server fills up part way, nothing is imported.
export async function runImport(a:Actor,text:string,versionId:string,serverId:string):Promise<ImportResult>{
 const parsed=parseCustomerCsv(text);if(parsed.fatal)throw Error('import_'+parsed.fatal);
 const c=await pool.connect();try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE');await requireAdmin(c,a);
  const needsAccess=parsed.rows.some(r=>!r.error&&r.expires);let product:{currency:string}|undefined;
  if(needsAccess){if(!versionId||!serverId)throw Error('plan_required');const data=await catalogue(c,a);product=Object.values(build(a,data)).flat().find(p=>p.id===versionId&&p.locations.some(l=>l.serverId===serverId));if(!product)throw Error('plan_not_available');}
  const have=new Set((await c.query('SELECT lower(email) AS e FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId])).rows.map(r=>r.e as string));
  const res:ImportResult={created:0,skippedExisting:0,withAccess:0,withoutAccess:0,skippedInvalid:0};
  for(const r of parsed.rows){
   if(r.error){res.skippedInvalid++;continue;}if(have.has(r.email)){res.skippedExisting++;continue;}
   const customer=randomUUID();await c.query('INSERT INTO customer_accounts(organisation_id,seller_id,id,email,display_name) VALUES($1,$2,$3,$4,$5)',[a.organisationId,a.sellerId,customer,r.email,r.name]);res.created++;
   if(r.expires&&product){
    const days=daysUntil(r.expires);await requireCapacity(c,a.organisationId,serverId,a.sellerId,customer);
    const sub=randomUUID(),grant=randomUUID(),end=new Date(Date.now()+days*86400000),start=new Date();
    await c.query("INSERT INTO commercial_subscriptions(organisation_id,seller_id,id,customer_id,version_id,provider,server_id,state,period_start,period_end,price_minor,currency) SELECT $1,$2,$3,$4,v.id,v.provider,$6,'paid',$7,$8,0,$9 FROM plan_versions v WHERE v.organisation_id=$1 AND v.seller_id=$2 AND v.id=$5",[a.organisationId,a.sellerId,sub,customer,versionId,serverId,start,end,product.currency]);
    await c.query("INSERT INTO manual_grants(organisation_id,seller_id,id,customer_id,subscription_id,kind,days,starts_at,ends_at,note,recorded_by) VALUES($1,$2,$3,$4,$5,'import',$6,$7,$8,'Imported with an existing end date',$9)",[a.organisationId,a.sellerId,grant,customer,sub,days,start,end,a.userId]);
    await c.query("INSERT INTO provider_jobs(organisation_id,seller_id,id,operation_key,kind,payload) VALUES($1,$2,$3,$4,'sandbox_reconcile',$5)",[a.organisationId,a.sellerId,randomUUID(),'import:'+grant,JSON.stringify({subscriptionId:sub})]);
    res.withAccess++;
   }else res.withoutAccess++;
  }
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'customers.imported',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({created:res.created,withAccess:res.withAccess})]);
  await c.query('COMMIT');return res;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
