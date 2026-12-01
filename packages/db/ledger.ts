import {pool} from './connection.ts';
import {DomainError} from '../domain/catalogue.ts';
type Scope={organisationId:string;sellerId:string};
export async function applyCredit(scope:Scope,operationKey:string,delta:bigint,reason:string){
 if(delta===0n||!operationKey||operationKey.length>200||!reason||reason.length>200)throw new DomainError('invalid_credit_operation');
 const c=await pool.connect();try{await c.query('BEGIN');
 const wallet=await c.query('SELECT balance_units,reserved_units FROM credit_wallets WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',[scope.organisationId,scope.sellerId]);
 if(!wallet.rowCount)throw new DomainError('wallet_not_found');
 const before=BigInt(wallet.rows[0].balance_units);
 const previous=await c.query('SELECT delta_units,reason FROM credit_entries WHERE organisation_id=$1 AND seller_id=$2 AND operation_key=$3',[scope.organisationId,scope.sellerId,operationKey]);
 if(previous.rowCount){if(BigInt(previous.rows[0].delta_units)!==delta||previous.rows[0].reason!==reason)throw new DomainError('idempotency_conflict');await c.query('COMMIT');return {balance:before,duplicate:true};}
 const after=before+delta;if(after<BigInt(wallet.rows[0].reserved_units))throw new DomainError('insufficient_credits');
 await c.query('INSERT INTO credit_entries(organisation_id,seller_id,operation_key,delta_units,reason) VALUES($1,$2,$3,$4,$5)',[scope.organisationId,scope.sellerId,operationKey,delta.toString(),reason]);
 await c.query('UPDATE credit_wallets SET balance_units=$3 WHERE organisation_id=$1 AND seller_id=$2',[scope.organisationId,scope.sellerId,after.toString()]);
 await c.query('COMMIT');return {balance:after,duplicate:false};
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
