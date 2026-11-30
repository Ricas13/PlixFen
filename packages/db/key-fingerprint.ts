import {createHash} from 'node:crypto';
import {pool as rawPool,withSystem} from './connection.ts';
const pool={query:(text:string,values?:unknown[])=>withSystem(()=>rawPool.query(text,values as unknown[]) as unknown as Promise<{rows:any[]}>)};
// Every node of one installation must use the same encryption keys. The first node records a short one-way fingerprint of each key;
// later nodes compare theirs and refuse to start on a mismatch, instead of failing later with credentials that only some nodes can read.
const fp=(key:string)=>createHash('sha256').update('plixfen-key-fingerprint:'+key).digest('hex').slice(0,16);
const keys=(env:Record<string,string|undefined>)=>[['media',env.MEDIA_ENCRYPTION_KEY],['auth',env.AUTH_ENCRYPTION_KEY]] as const;
export async function checkKeyFingerprints(env:Record<string,string|undefined>=process.env){
 for(const [name,key] of keys(env)){
  if(!key)continue;const mine=fp(key);
  await pool.query('INSERT INTO key_fingerprints(name,fingerprint) VALUES($1,$2) ON CONFLICT(name) DO NOTHING',[name,mine]);
  const stored=(await pool.query('SELECT fingerprint FROM key_fingerprints WHERE name=$1',[name])).rows[0]?.fingerprint;
  if(stored!==mine){
   if(env.ACCEPT_KEY_CHANGE==='true'){await pool.query('UPDATE key_fingerprints SET fingerprint=$2,set_at=now() WHERE name=$1',[name,mine]);continue;}
   throw Error('encryption_key_mismatch:'+name+' - this node uses a different '+name+' encryption key from the rest of the platform. Use the same key on every node, rotate keys with the rotate-keys tool, or set ACCEPT_KEY_CHANGE=true once if the change is intentional.');
  }
 }
}
// Called by the key-rotation tool after a successful rotation so the new keys become the platform's keys.
export async function setKeyFingerprints(env:{media?:string;auth?:string}){
 for(const [name,key] of [['media',env.media],['auth',env.auth]] as const)if(key)await pool.query('INSERT INTO key_fingerprints(name,fingerprint) VALUES($1,$2) ON CONFLICT(name) DO UPDATE SET fingerprint=excluded.fingerprint,set_at=now()',[name,fp(key)]);
}
export const keyFingerprint=fp;
