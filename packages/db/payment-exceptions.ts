import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {grantAccess} from './manual-access.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export type ExceptionRow={id:string;kind:'unmatched'|'extra_payment'|'amount_differs'|'paid_after_expiry'|'needs_review';provider:string;externalPaymentId:string;amountMinor:number;expectedMinor:number|null;currency:string;detail:string;state:'open'|'resolved';createdAt:Date;resolvedAt:Date|null;resolution:string|null;customer:string|null;subscriptionId:string|null};
export const kindTitle:Record<ExceptionRow['kind'],string>={unmatched:'Payment not matched to a customer',extra_payment:'Paid twice',amount_differs:'Different amount',paid_after_expiry:'Paid after the checkout expired',needs_review:'Check this one'};
const requireStaff=async(a:Actor)=>{if(!(await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');};
export async function listExceptions(a:Actor,state:'open'|'all'='open',limit=50):Promise<ExceptionRow[]>{
 const r=await pool.query("SELECT e.*,c.display_name FROM payment_exceptions e LEFT JOIN customer_accounts c ON (c.organisation_id,c.seller_id,c.id)=(e.organisation_id,e.seller_id,e.customer_id) WHERE e.organisation_id=$1 AND e.seller_id=$2 AND ($3='all' OR e.state='open') ORDER BY (e.state='open') DESC,e.created_at DESC LIMIT $4",[a.organisationId,a.sellerId,state,limit]);
 return r.rows.map(x=>({id:x.id,kind:x.kind,provider:x.provider,externalPaymentId:x.external_payment_id,amountMinor:Number(x.amount_minor),expectedMinor:x.expected_minor===null?null:Number(x.expected_minor),currency:x.currency,detail:x.detail,state:x.state,createdAt:x.created_at,resolvedAt:x.resolved_at,resolution:x.resolution,customer:x.display_name,subscriptionId:x.subscription_id}));
}
export async function openExceptionCount(org:string,seller:string){return Number((await pool.query("SELECT count(*)::int AS n FROM payment_exceptions WHERE organisation_id=$1 AND seller_id=$2 AND state='open'",[org,seller])).rows[0].n);}
// "This is fine" / "I fixed it elsewhere": closes the item with a short note.
export async function resolveException(a:Actor,id:string,note:string){
 await requireStaff(a);const text=note.replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim().slice(0,200)||'Checked';
 const r=await pool.query("UPDATE payment_exceptions SET state='resolved',resolved_at=now(),resolved_by=$4,resolution=$5 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='open'",[a.organisationId,a.sellerId,id,a.userId,text]);
 if(!r.rowCount)throw Error('exception_not_found');
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'payment.exception_resolved',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({exceptionId:id})]);
}
// Repair for a payment we could not match: give the right customer the plan for the days they paid for. Uses the manual-payment ledger so the money counts in profit.
export async function assignUnmatched(a:Actor,id:string,f:{customerId:string;versionId:string;serverId:string;days:string}){
 await requireStaff(a);
 // Claim the payment first, in one atomic step, so two repairs at once (or a repeat after a crash) can never credit the same money twice. If the grant then fails, it is handed back.
 // A crash between the two steps leaves the payment "resolved" with no access granted: that under-credits (safe, visible in the ledger) instead of crediting twice.
 const e=(await pool.query("UPDATE payment_exceptions SET state='resolved',resolved_at=now(),resolved_by=$4,resolution='Being assigned' WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 AND state='open' AND kind='unmatched' RETURNING *",[a.organisationId,a.sellerId,id,a.userId])).rows[0];if(!e)throw Error('exception_not_found');
 let out;try{
  out=await grantAccess(a,{customerId:f.customerId,versionId:f.versionId,serverId:f.serverId,days:f.days,kind:'payment',method:'other',amount:(Number(e.amount_minor)/100).toFixed(2),currency:e.currency,note:('Processor payment '+e.external_payment_id).slice(0,200)});
 }catch(err){await pool.query("UPDATE payment_exceptions SET state='open',resolved_at=NULL,resolved_by=NULL,resolution=NULL WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[a.organisationId,a.sellerId,id]);throw err;}
 await pool.query("UPDATE payment_exceptions SET resolution=$4,customer_id=$5,subscription_id=$6 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[a.organisationId,a.sellerId,id,'Access given to the customer',f.customerId,out.subscriptionId]);
 return out;
}
