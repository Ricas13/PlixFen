import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {parseCurrency,type Parsed} from '../domain/currency.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export async function getCurrency(org:string,seller:string){return (await pool.query('SELECT currency FROM seller_preferences WHERE organisation_id=$1 AND seller_id=$2',[org,seller])).rows[0]?.currency as string|undefined??null;}
// A seller (administrator or reseller) types a symbol, name or ISO code. Anything ambiguous or unknown is returned for the person to resolve.
export async function setCurrency(a:Actor,input:string):Promise<Parsed>{
 const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId]);if(!m.rowCount)throw Error('forbidden');
 const p=parseCurrency(input);if(!p.ok)return p;
 await pool.query('INSERT INTO seller_preferences(organisation_id,seller_id,currency) VALUES($1,$2,$3) ON CONFLICT(organisation_id,seller_id) DO UPDATE SET currency=excluded.currency,updated_at=now()',[a.organisationId,a.sellerId,p.code]);
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'settings.currency',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({currency:p.code})]);
 return p;
}
