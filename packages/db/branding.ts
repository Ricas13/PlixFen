import {pool} from './connection.ts';
import {randomUUID} from 'node:crypto';
import {validateBranding,defaultBranding,type Branding} from '../domain/branding.ts';
type Scope={organisationId:string;sellerId:string;userId:string;role?:string};
export async function getBranding(sellerId:string):Promise<Branding>{
 const r=await pool.query('SELECT display_name,accent_hex,logo_url FROM seller_branding WHERE seller_id=$1',[sellerId]);
 if(r.rowCount!==1)return defaultBranding;
 return {displayName:r.rows[0].display_name,accent:r.rows[0].accent_hex,logoUrl:r.rows[0].logo_url};
}
export async function saveBranding(scope:Scope,input:{displayName:string;accent:string;logoUrl?:string}){
 const b=validateBranding(input);const c=await pool.connect();
 try{await c.query('BEGIN');
  const m=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[scope.organisationId,scope.sellerId,scope.userId]);
  if(!m.rowCount)throw Error('forbidden');
  await c.query('INSERT INTO seller_branding(organisation_id,seller_id,display_name,accent_hex,logo_url) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organisation_id,seller_id) DO UPDATE SET display_name=excluded.display_name,accent_hex=excluded.accent_hex,logo_url=excluded.logo_url,updated_at=now()',[scope.organisationId,scope.sellerId,b.displayName,b.accent,b.logoUrl]);
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'storefront.branding_updated',$4)",[scope.organisationId,randomUUID(),scope.userId,JSON.stringify({sellerId:scope.sellerId})]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
