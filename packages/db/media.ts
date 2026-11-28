import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {discoverMedia,encryptCredential,decryptCredential} from '../domain/media-discovery.ts';
type Scope={organisationId:string;userId:string|null};
const allowed=()=> (process.env.MEDIA_ALLOWED_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean);
const master=()=>process.env.MEDIA_ENCRYPTION_KEY??'';
const context=(s:Scope,id:string)=>s.organisationId+':'+id;
async function lookup(s:Scope,id:string){const r=await pool.query('SELECT * FROM media_servers WHERE organisation_id=$1 AND id=$2',[s.organisationId,id]);if(!r.rowCount)throw new Error('server_not_found');return r.rows[0];}
export async function connectServer(s:Scope,id:string,url:string,apiKey:string,expectedCipher?:string){
 const before=await lookup(s,id);
 if(expectedCipher!==undefined&&before.encrypted_api_key!==expectedCipher)throw Error('connection_changed');
 const encrypted=encryptCredential(apiKey,master(),context(s,id));
 const result=await discoverMedia(before.provider,url,apiKey,allowed());
 const c=await pool.connect();try{await c.query('BEGIN');
 const current=await c.query('SELECT external_server_id,encrypted_api_key FROM media_servers WHERE organisation_id=$1 AND id=$2 FOR UPDATE',[s.organisationId,id]);
 if(!current.rowCount)throw new Error('server_not_found');
 if(current.rows[0].encrypted_api_key!==before.encrypted_api_key)throw Error('connection_changed');
 if(current.rows[0].external_server_id&&current.rows[0].external_server_id!==result.id)throw new Error('provider_identity_changed');
 await c.query('UPDATE media_servers SET external_server_id=$3,base_url=$4,encrypted_api_key=$5,available=true,stream_limit_verified=false,last_discovery_at=now(),last_discovery_attempt_at=now() WHERE organisation_id=$1 AND id=$2',[s.organisationId,id,result.id,result.base,encrypted]);
 await c.query('UPDATE discovered_libraries SET present=false WHERE organisation_id=$1 AND server_id=$2',[s.organisationId,id]);
 for(const library of result.libraries)await c.query('INSERT INTO discovered_libraries(organisation_id,server_id,external_id,name,present) VALUES($1,$2,$3,$4,true) ON CONFLICT(organisation_id,server_id,external_id) DO UPDATE SET name=excluded.name,present=true',[s.organisationId,id,library.id,library.name]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'server.discovery_verified',$4)",[s.organisationId,randomUUID(),s.userId,JSON.stringify({serverId:id,libraries:result.libraries.length})]);
 await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
export async function refreshServer(s:Scope,id:string){const row=await lookup(s,id);if(!row.base_url||!row.encrypted_api_key)throw new Error('server_not_found');try{await connectServer(s,id,row.base_url,decryptCredential(row.encrypted_api_key,master(),context(s,id)),row.encrypted_api_key);}catch(e){await pool.query('UPDATE media_servers SET available=false,stream_limit_verified=false,last_discovery_attempt_at=now() WHERE organisation_id=$1 AND id=$2 AND encrypted_api_key=$3',[s.organisationId,id,row.encrypted_api_key]);throw e;}}
export async function mapLibrary(s:Scope,id:string,group:string,external:string){const c=await pool.connect();try{await c.query('BEGIN');
 const found=await c.query('SELECT 1 FROM discovered_libraries WHERE organisation_id=$1 AND server_id=$2 AND external_id=$3 AND present FOR SHARE',[s.organisationId,id,external]);const g=await c.query('SELECT 1 FROM library_groups WHERE organisation_id=$1 AND id=$2',[s.organisationId,group]);if(!found.rowCount||!g.rowCount)throw new Error('library_not_found');
 await c.query('INSERT INTO library_mappings VALUES($1,$2,$3,$4) ON CONFLICT(organisation_id,server_id,group_id) DO UPDATE SET external_library_id=excluded.external_library_id',[s.organisationId,id,group,external]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'library.mapping_saved',$4)",[s.organisationId,randomUUID(),s.userId,JSON.stringify({serverId:id,groupId:group})]);await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}}
