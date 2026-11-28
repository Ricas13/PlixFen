import {randomUUID} from 'node:crypto';import {pool} from './connection.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export async function customerReceipts(a:Actor){
 const r=await pool.query(`SELECT q.name,p.amount_minor,p.currency,p.settled_at,m.provider,coalesce(t.refunded_minor,0) AS refunded_minor FROM customer_user_links l JOIN memberships u ON (u.organisation_id,u.seller_id,u.user_id)=(l.organisation_id,l.seller_id,l.user_id) JOIN checkout_intents q ON (q.organisation_id,q.seller_id,q.customer_id)=(l.organisation_id,l.seller_id,l.customer_id) JOIN payment_transactions p ON (p.organisation_id,p.seller_id,p.checkout_id)=(q.organisation_id,q.seller_id,q.id) JOIN merchant_accounts m ON (m.organisation_id,m.seller_id,m.id)=(p.organisation_id,p.seller_id,p.merchant_id) LEFT JOIN payment_refund_totals t ON (t.organisation_id,t.seller_id,t.payment_id)=(p.organisation_id,p.seller_id,p.id) WHERE l.organisation_id=$1 AND l.seller_id=$2 AND l.user_id=$3 AND u.role='customer' AND q.state='settled' AND m.test_mode ORDER BY p.settled_at DESC LIMIT 100`,[a.organisationId,a.sellerId,a.userId]);return r.rows;
}
export async function updateCustomerDisplayName(a:Actor,name:string){
 const display=name.trim();if(display.length<1||display.length>100||/[\x00-\x1f\x7f]/.test(display))throw Error('invalid_form');
 const c=await pool.connect();try{await c.query('BEGIN');
 const result=await c.query(`UPDATE customer_accounts c SET display_name=$4 FROM customer_user_links l,memberships u WHERE (c.organisation_id,c.seller_id,c.id)=(l.organisation_id,l.seller_id,l.customer_id) AND (u.organisation_id,u.seller_id,u.user_id)=(l.organisation_id,l.seller_id,l.user_id) AND l.organisation_id=$1 AND l.seller_id=$2 AND l.user_id=$3 AND u.role='customer' RETURNING c.id`,[a.organisationId,a.sellerId,a.userId,display]);if(!result.rowCount)throw Error('forbidden');
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'customer.profile_updated',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({sellerId:a.sellerId,customerId:result.rows[0].id})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
