import {randomBytes,randomUUID} from 'node:crypto';
import {Resolver as DnsResolver} from 'node:dns/promises';
import {pool,withSystem} from './connection.ts';
import {validateHostname,newToken,checkDns,MAX_DOMAINS_PER_SELLER,type Resolver} from '../domain/custom-domains.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
const platformHost=()=>{try{return new URL(process.env.PUBLIC_ORIGIN??'').hostname;}catch{return undefined;}};
export const customDomainsConfigured=()=>Boolean(process.env.CUSTOM_DOMAIN_TARGET||process.env.CUSTOM_DOMAIN_IPS);
const cfg=()=>({target:process.env.CUSTOM_DOMAIN_TARGET||undefined,ips:(process.env.CUSTOM_DOMAIN_IPS??'').split(',').map(s=>s.trim()).filter(Boolean)});
export const systemResolver=():Resolver=>new DnsResolver({timeout:4000,tries:2}) as unknown as Resolver;
async function manager(a:Actor){const m=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId]);if(!m.rowCount)throw Error('forbidden');}
const audit=(org:string,actor:string|null,action:string,meta:Record<string,string>)=>pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,$4,$5)",[org,randomUUID(),actor,action,JSON.stringify(meta)]);
export async function listDomains(a:Actor){await manager(a);return (await pool.query('SELECT id,hostname,token,state,failures,verified_at,checked_at FROM custom_domains WHERE organisation_id=$1 AND seller_id=$2 ORDER BY created_at',[a.organisationId,a.sellerId])).rows;}
export async function addDomain(a:Actor,raw:string){
 await manager(a);if(!customDomainsConfigured())throw Error('custom_domains_not_configured');const host=validateHostname(raw,platformHost());
 const n=Number((await pool.query('SELECT count(*) AS n FROM custom_domains WHERE organisation_id=$1 AND seller_id=$2',[a.organisationId,a.sellerId])).rows[0].n);if(n>=MAX_DOMAINS_PER_SELLER)throw Error('domain_limit');
 try{await pool.query('INSERT INTO custom_domains(organisation_id,seller_id,id,hostname,token) VALUES($1,$2,$3,$4,$5)',[a.organisationId,a.sellerId,randomUUID(),host,newToken(randomBytes(16))]);}
 catch(e){if((e as {code?:string}).code==='23505')throw Error('domain_taken');throw e;}
 await audit(a.organisationId,a.userId,'domain.added',{hostname:host});
}
export async function removeDomain(a:Actor,id:string){await manager(a);const r=await pool.query('DELETE FROM custom_domains WHERE organisation_id=$1 AND seller_id=$2 AND id=$3 RETURNING hostname',[a.organisationId,a.sellerId,id]);if(!r.rowCount)throw Error('domain_not_found');cache.clear();await audit(a.organisationId,a.userId,'domain.removed',{hostname:r.rows[0].hostname});}
async function apply(row:{organisation_id:string;seller_id:string;id:string;hostname:string;token:string;state:string;failures:number},r:Resolver,actor:string|null){
 const res=await checkDns(row.hostname,row.token,r,cfg());const ok=res.txt&&res.routed;
 if(ok){await pool.query("UPDATE custom_domains SET state='active',failures=0,checked_at=now(),verified_at=COALESCE(verified_at,now()) WHERE organisation_id=$1 AND id=$2",[row.organisation_id,row.id]);if(row.state!=='active')await audit(row.organisation_id,actor,'domain.activated',{hostname:row.hostname});}
 else{
  // An active domain survives brief DNS trouble; three consecutive failed checks stop it being served.
  const failures=row.failures+1;const state=row.state==='active'?(failures>=3?'failed':'active'):row.state==='failed'?'failed':'pending';
  await pool.query('UPDATE custom_domains SET state=$3,failures=$4,checked_at=now() WHERE organisation_id=$1 AND id=$2',[row.organisation_id,row.id,state,failures]);
  if(row.state==='active'&&state==='failed')await audit(row.organisation_id,actor,'domain.failed',{hostname:row.hostname});
 }
 cache.clear();return res;
}
export async function verifyDomain(a:Actor,id:string,r:Resolver=systemResolver()){
 await manager(a);const row=(await pool.query('SELECT * FROM custom_domains WHERE organisation_id=$1 AND seller_id=$2 AND id=$3',[a.organisationId,a.sellerId,id])).rows[0];if(!row)throw Error('domain_not_found');
 return apply(row,r,a.userId);
}
// Worker: re-check pending, active and failed domains (pending ones activate as soon as DNS propagates).
export async function recheckDomains(r:Resolver=systemResolver()){
 if(!customDomainsConfigured())return 0;
 const rows=await withSystem(async()=>(await pool.query("SELECT * FROM custom_domains WHERE (state<>'pending' OR created_at>now()-interval '30 days') AND (checked_at IS NULL OR checked_at<now()-interval '10 minutes') ORDER BY checked_at NULLS FIRST LIMIT 100")).rows);
 // Ten at a time: sellers' DNS servers can be slow, and a hundred slow ones in a row would stall the worker for everyone.
 for(let i=0;i<rows.length;i+=10)await Promise.all(rows.slice(i,i+10).map(async row=>{try{await withSystem(()=>apply(row,r,null));}catch{/* retried next cycle */}}));
 return rows.length;
}
// Host lookup for routing (system scope; cached briefly so every request does not hit the database).
const cache=new Map<string,{at:number;v:{organisationId:string;sellerId:string}|null}>();
export async function activeDomainFor(host:string){
 const hit=cache.get(host);if(hit&&Date.now()-hit.at<(hit.v?30000:10000))return hit.v;
 const row=(await withSystem(()=>pool.query("SELECT organisation_id,seller_id FROM custom_domains WHERE hostname=$1 AND state='active'",[host]))).rows[0];
 const v=row?{organisationId:row.organisation_id as string,sellerId:row.seller_id as string}:null;if(cache.size>5000)cache.clear();cache.set(host,{at:Date.now(),v});return v;
}
export const clearDomainCache=()=>cache.clear();
