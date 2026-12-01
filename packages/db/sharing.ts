import {pool} from './connection.ts';
import {threshold} from '../domain/sharing.ts';
export const sharingThreshold=()=>threshold(process.env.SHARING_ADDRESS_THRESHOLD);
// Customers (of this seller) whose login was used from many addresses in the last 24 hours.
export async function possibleSharing(org:string,seller:string,limit=100):Promise<{customerId:string;addresses:number}[]>{
 const r=await pool.query("SELECT l.customer_id,count(DISTINCT a.address)::int AS n FROM portal_activity a JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.user_id)=(a.organisation_id,a.seller_id,a.user_id) WHERE a.organisation_id=$1 AND a.seller_id=$2 AND a.role='customer' AND a.address IS NOT NULL AND a.impersonator_id IS NULL AND a.created_at>now()-interval '24 hours' GROUP BY l.customer_id HAVING count(DISTINCT a.address)>=$3 ORDER BY 2 DESC LIMIT $4",[org,seller,sharingThreshold(),limit]);
 return r.rows.map(x=>({customerId:x.customer_id,addresses:Number(x.n)}));
}
export async function addressesFor(org:string,seller:string,customerId:string){
 return Number((await pool.query("SELECT count(DISTINCT a.address)::int AS n FROM portal_activity a JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.user_id)=(a.organisation_id,a.seller_id,a.user_id) WHERE a.organisation_id=$1 AND a.seller_id=$2 AND l.customer_id=$3 AND a.role='customer' AND a.address IS NOT NULL AND a.impersonator_id IS NULL AND a.created_at>now()-interval '24 hours'",[org,seller,customerId])).rows[0].n);
}
