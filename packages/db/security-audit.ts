import {pool,withSystem} from './connection.ts';
// Records a security-relevant event for the acting identity in every workspace it belongs to, so each
// tenant's audit log (and notifications) can see events concerning its own people. Metadata is
// deliberately minimal: never passwords, codes, tokens, emails or addresses.
export async function auditUser(userId:string,action:string,metadata:Record<string,string|number|boolean>={}){
 if(!/^[a-z]+\.[a-z_]+$/.test(action))throw Error('invalid_audit_action');
 await withSystem(()=>pool.query('INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) SELECT DISTINCT m.organisation_id,gen_random_uuid(),$1::uuid,$2::text,$3::jsonb FROM memberships m WHERE m.user_id=$1::uuid',[userId,action,JSON.stringify(metadata)]));
}
