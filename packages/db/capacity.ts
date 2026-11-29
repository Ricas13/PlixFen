import type {PoolClient} from 'pg';
export async function requireCapacity(c:PoolClient,org:string,server:string,seller:string,customer:string){
 const target=await c.query('SELECT max_active_customers FROM media_servers WHERE organisation_id=$1 AND id=$2 AND sandbox_only FOR UPDATE',[org,server]);
 if(!target.rowCount||target.rows[0].max_active_customers===null)throw Error('capacity_not_configured');
 // No local expiry is assumed for a Stripe checkout whose creation may have started.
 await c.query("UPDATE checkout_intents SET state='expired' WHERE organisation_id=$1 AND server_id=$2 AND state='pending' AND expires_at<=now() AND launch_started_at IS NULL AND NOT EXISTS(SELECT 1 FROM checkout_funding f WHERE (f.organisation_id,f.seller_id,f.checkout_id)=(checkout_intents.organisation_id,checkout_intents.seller_id,checkout_intents.id))",[org,server]);
 const rows=await c.query(`WITH occupants AS (SELECT seller_id,customer_id FROM commercial_subscriptions WHERE organisation_id=$1 AND server_id=$2 AND state IN ('paid','trial') AND period_end>now() UNION SELECT seller_id,customer_id FROM checkout_intents WHERE organisation_id=$1 AND server_id=$2 AND state='pending' UNION SELECT seller_id,customer_id FROM recurring_contracts WHERE organisation_id=$1 AND server_id=$2 AND status<>'ended' UNION SELECT seller_id,customer_id FROM migration_executions WHERE organisation_id=$1 AND destination_id=$2 AND state NOT IN ('completed','rolled_back','recovered')) SELECT count(*) AS total,coalesce(bool_or(seller_id=$3 AND customer_id=$4),false) AS already_present FROM occupants`,[org,server,seller,customer]);
 if(!rows.rows[0].already_present&&Number(rows.rows[0].total)>=target.rows[0].max_active_customers)throw Error('server_capacity_exhausted');
}
