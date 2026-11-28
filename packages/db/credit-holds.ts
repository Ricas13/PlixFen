import {pool} from './connection.ts';
type Scope={organisationId:string;sellerId:string};
export async function reserveCredits(s:Scope,key:string,rateVersion:string,units:bigint,quote:unknown,expiresAt:Date){
 if(!key||key.length>180||units<=0n||expiresAt.getTime()<=Date.now())throw Error('invalid_credit_hold');
 const c=await pool.connect();const scope=[s.organisationId,s.sellerId];try{await c.query('BEGIN');
 const w=await c.query('SELECT balance_units,reserved_units FROM credit_wallets WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',scope);if(!w.rowCount)throw Error('wallet_not_found');
 const data=JSON.stringify(quote);const previous=await c.query('SELECT *,quote=$4::jsonb AS same_quote FROM credit_holds WHERE organisation_id=$1 AND seller_id=$2 AND operation_key=$3',[...scope,key,data]);
 if(previous.rowCount){const p=previous.rows[0];if(BigInt(p.units)!==units||p.rate_version_id!==rateVersion||!p.same_quote)throw Error('idempotency_conflict');await c.query('COMMIT');return p.state;}
 if(BigInt(w.rows[0].balance_units)-BigInt(w.rows[0].reserved_units)<units)throw Error('insufficient_credits');
 await c.query("INSERT INTO credit_holds VALUES($1,$2,$3,$4,$5,$6,'reserved',$7)",[...scope,key,units.toString(),rateVersion,data,expiresAt]);
 await c.query('UPDATE credit_wallets SET reserved_units=reserved_units+$3 WHERE organisation_id=$1 AND seller_id=$2',[...scope,units.toString()]);
 await c.query('COMMIT');return 'reserved';
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function finalizeCreditHold(s:Scope,key:string,action:'capture'|'release'){
 if(!['capture','release'].includes(action))throw Error('invalid_credit_hold');
 const c=await pool.connect();const scope=[s.organisationId,s.sellerId];try{await c.query('BEGIN');
 const w=await c.query('SELECT 1 FROM credit_wallets WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',scope);if(!w.rowCount)throw Error('wallet_not_found');
 const r=await c.query('SELECT *,expires_at>now() AS valid FROM credit_holds WHERE organisation_id=$1 AND seller_id=$2 AND operation_key=$3 FOR UPDATE',[...scope,key]);if(!r.rowCount)throw Error('hold_not_found');
 const hold=r.rows[0],state=action==='capture'?'captured':'released';if(hold.state===state){await c.query('COMMIT');return state;}if(hold.state!=='reserved'||(action==='capture'&&!hold.valid))throw Error('hold_conflict');
 if(action==='capture'){await c.query('INSERT INTO credit_entries(organisation_id,seller_id,operation_key,delta_units,reason) VALUES($1,$2,$3,$4,$5)',[...scope,'capture:'+key,(-BigInt(hold.units)).toString(),'credit_hold_capture']);}
 await c.query('UPDATE credit_wallets SET reserved_units=reserved_units-$3,balance_units=balance_units-$4 WHERE organisation_id=$1 AND seller_id=$2',[...scope,hold.units,action==='capture'?hold.units:'0']);
 await c.query('UPDATE credit_holds SET state=$4 WHERE organisation_id=$1 AND seller_id=$2 AND operation_key=$3',[...scope,key,state]);await c.query('COMMIT');return state;
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
