import {randomUUID} from 'node:crypto';import {pool} from './connection.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export async function saveSellerTax(a:Actor,t:{rateBps:number;label:string;legalName:string|null;registrationNumber:string|null}){
 const c=await pool.connect();try{await c.query('BEGIN');
 if(!(await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');
 await c.query('INSERT INTO seller_tax_rates(organisation_id,seller_id,id,rate_bps,label,legal_name,registration_number,set_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[a.organisationId,a.sellerId,randomUUID(),t.rateBps,t.label,t.legalName,t.registrationNumber,a.userId]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'seller.tax_changed',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({sellerId:a.sellerId,rateBps:t.rateBps})]);
 await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function currentSellerTax(org:string,seller:string){
 return (await pool.query('SELECT rate_bps,label,legal_name,registration_number FROM seller_tax_rates WHERE organisation_id=$1 AND seller_id=$2 ORDER BY effective_from DESC,id DESC LIMIT 1',[org,seller])).rows[0]??null;
}
// The rate that applied when a payment was made.
export async function taxRateAt(org:string,seller:string,at:Date){
 return (await pool.query('SELECT rate_bps,label,legal_name,registration_number FROM seller_tax_rates WHERE organisation_id=$1 AND seller_id=$2 AND effective_from<=$3 ORDER BY effective_from DESC,id DESC LIMIT 1',[org,seller,at])).rows[0]??null;
}
