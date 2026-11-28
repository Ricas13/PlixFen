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
 const sameCredential=Boolean(before.encrypted_api_key&&before.base_url&&decryptCredential(before.encrypted_api_key,master(),context(s,id))===apiKey);
 const encrypted=sameCredential?before.encrypted_api_key:encryptCredential(apiKey,master(),context(s,id));
 const result=await discoverMedia(before.provider,url,apiKey,allowed());
 const c=await pool.connect();try{await c.query('BEGIN');
 const current=await c.query('SELECT external_server_id,encrypted_api_key FROM media_servers WHERE organisation_id=$1 AND id=$2 FOR UPDATE',[s.organisationId,id]);
 if(!current.rowCount)throw new Error('server_not_found');
 if(current.rows[0].encrypted_api_key!==before.encrypted_api_key)throw Error('connection_changed');
 if(current.rows[0].external_server_id&&current.rows[0].external_server_id!==result.id)throw new Error('provider_identity_changed');
 const retain=sameCredential&&before.base_url===result.base&&before.external_server_id===result.id;
 if(!retain)await c.query('DELETE FROM sandbox_capability_attestations WHERE organisation_id=$1 AND server_id=$2',[s.organisationId,id]);
 await c.query(`UPDATE media_servers SET external_server_id=$3,base_url=$4,encrypted_api_key=$5,available=true,stream_limit_verified=EXISTS(SELECT 1 FROM sandbox_capability_attestations a WHERE a.organisation_id=$1 AND a.server_id=$2 AND a.expires_at>now()),last_discovery_at=now(),last_discovery_attempt_at=now() WHERE organisation_id=$1 AND id=$2`,[s.organisationId,id,result.id,result.base,encrypted]);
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

export async function attestSandboxPlayback(s:Scope,id:string,note:string){
 if(process.env.ENABLE_PROVIDER_SANDBOX!=='true'||!s.userId||note.trim().length<30||note.length>1000)throw Error('invalid_attestation');
 const c=await pool.connect();try{await c.query('BEGIN');
 const admin=await c.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND user_id=$2 AND role='admin'",[s.organisationId,s.userId]);if(!admin.rowCount)throw Error('invalid_attestation');
 const r=await c.query("SELECT * FROM media_servers WHERE organisation_id=$1 AND id=$2 AND sandbox_only AND available AND provider IN ('silo','jellyfin','emby') AND last_discovery_at>now()-interval '1 hour' FOR UPDATE",[s.organisationId,id]);if(!r.rowCount)throw Error('invalid_attestation');
 const server=r.rows[0];const sandbox=(process.env.MEDIA_SANDBOX_ORIGINS??'').split(',').map(x=>x.trim());if(!server.base_url||!sandbox.includes(new URL(server.base_url).origin)||!allowed().includes(new URL(server.base_url).origin)||!server.encrypted_api_key)throw Error('invalid_attestation');
 await c.query("INSERT INTO sandbox_capability_attestations(organisation_id,server_id,actor_id,note,expires_at) VALUES($1,$2,$3,$4,now()+interval '7 days') ON CONFLICT(organisation_id,server_id) DO UPDATE SET actor_id=excluded.actor_id,note=excluded.note,expires_at=excluded.expires_at,created_at=now()",[s.organisationId,id,s.userId,note.trim()]);
 await c.query('UPDATE media_servers SET stream_limit_verified=true WHERE organisation_id=$1 AND id=$2',[s.organisationId,id]);
 await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'server.sandbox_playback_attested',$4)",[s.organisationId,randomUUID(),s.userId,JSON.stringify({serverId:id})]);await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
}
