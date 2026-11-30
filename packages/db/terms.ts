import {pool} from './connection.ts';
import type {PoolClient} from 'pg';
import {randomUUID} from 'node:crypto';
import {parseLegalUrl,needsAcceptance,hasTerms,type Terms} from '../domain/terms.ts';
export async function getTerms(sellerId:string):Promise<Terms>{
 const r=(await pool.query('SELECT terms_url,privacy_url,terms_version FROM seller_branding WHERE seller_id=$1',[sellerId])).rows[0];
 return {termsUrl:r?.terms_url??null,privacyUrl:r?.privacy_url??null,version:Number(r?.terms_version??0)};
}
// Changing either link starts a new version, so customers are asked to agree again.
export async function saveTerms(a:{organisationId:string;sellerId:string;userId:string},input:{termsUrl:string;privacyUrl:string}){
 const termsUrl=parseLegalUrl(input.termsUrl),privacyUrl=parseLegalUrl(input.privacyUrl);
 const c=await pool.connect();try{await c.query('BEGIN');
  if(!(await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');
  const cur=(await c.query('SELECT terms_url,privacy_url,terms_version FROM seller_branding WHERE organisation_id=$1 AND seller_id=$2 FOR UPDATE',[a.organisationId,a.sellerId])).rows[0];
  const changed=!cur||cur.terms_url!==termsUrl||cur.privacy_url!==privacyUrl;
  if(cur){if(changed)await c.query('UPDATE seller_branding SET terms_url=$3,privacy_url=$4,terms_version=terms_version+(CASE WHEN $3::text IS NULL AND $4::text IS NULL THEN 0 ELSE 1 END),updated_at=now() WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId,termsUrl,privacyUrl]);}
  else{const org=(await c.query('SELECT name FROM organisations WHERE id=$1',[a.organisationId])).rows[0]?.name??'My storefront';
   await c.query("INSERT INTO seller_branding(organisation_id,seller_id,display_name,accent_hex,terms_url,privacy_url,terms_version) VALUES($1,$2,$3,'#0866e8',$4,$5,$6)",[a.organisationId,a.sellerId,String(org).replace(/[\u0000-\u001f<>]/g,' ').slice(0,60)||'My storefront',termsUrl,privacyUrl,termsUrl||privacyUrl?1:0]);}
  await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'storefront.terms_updated',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({set:Boolean(termsUrl||privacyUrl)})]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
// Records that this user agreed to the storefront's current terms. Called inside the registration / join transaction, and from the "we updated our terms" prompt.
export async function recordAcceptance(c:Pick<PoolClient,'query'>,org:string,seller:string,user:string,source:'register'|'join'|'update'){
 const t=(await c.query('SELECT terms_url,privacy_url,terms_version FROM seller_branding WHERE organisation_id=$1 AND seller_id=$2',[org,seller])).rows[0];if(!t||(!t.terms_url&&!t.privacy_url))return false;
 await c.query('INSERT INTO terms_acceptances(organisation_id,seller_id,user_id,terms_version,terms_url,privacy_url,source) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[org,seller,user,t.terms_version,t.terms_url,t.privacy_url,source]);return true;
}
export async function acceptCurrentTerms(org:string,seller:string,user:string){const c=await pool.connect();try{return await recordAcceptance(c,org,seller,user,'update');}finally{c.release();}}
export async function pendingTerms(org:string,seller:string,user:string):Promise<Terms|null>{
 const t=await getTerms(seller);if(!hasTerms(t))return null;
 const v=(await pool.query('SELECT max(terms_version) AS v FROM terms_acceptances WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3',[org,seller,user])).rows[0]?.v;
 return needsAcceptance(t,v===null||v===undefined?null:Number(v))?t:null;
}
