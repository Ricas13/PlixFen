import {pool} from './connection.ts';
import {encryptCredential,decryptCredential} from '../domain/media-discovery.ts';
// Re-encrypts every stored secret under new application keys. Each secret is bound to its context (AAD),
// so a row is decrypted with the OLD key using the same context the application uses and re-encrypted
// with the NEW key. All-or-nothing in one transaction; rows already under the new key are skipped so the
// tool is safe to re-run. Nothing secret is ever logged.
type Keys={old:string;next:string};
export type RotationConfig={media?:Keys;auth?:Keys;apply:boolean};
type Target={name:string;keyset:'media'|'auth';select:string;update:string;ctx:(r:any)=>string;column:string;idCols:string[]};
const targets:Target[]=[
 {name:'media_servers',keyset:'media',column:'encrypted_api_key',select:'SELECT organisation_id,id,encrypted_api_key AS box FROM media_servers WHERE encrypted_api_key IS NOT NULL',update:'UPDATE media_servers SET encrypted_api_key=$1 WHERE organisation_id=$2 AND id=$3',idCols:['organisation_id','id'],ctx:r=>r.organisation_id+':'+r.id},
 {name:'sandbox_assignments',keyset:'media',column:'password_box',select:'SELECT organisation_id,seller_id,subscription_id,password_box AS box FROM sandbox_assignments WHERE password_box IS NOT NULL',update:'UPDATE sandbox_assignments SET password_box=$1 WHERE organisation_id=$2 AND seller_id=$3 AND subscription_id=$4',idCols:['organisation_id','seller_id','subscription_id'],ctx:r=>'sandbox-password:'+r.organisation_id+':'+r.seller_id+':'+r.subscription_id},
 {name:'migration_executions',keyset:'media',column:'password_box',select:'SELECT id,organisation_id,seller_id,subscription_id,password_box AS box FROM migration_executions WHERE password_box IS NOT NULL',update:'UPDATE migration_executions SET password_box=$1 WHERE id=$2',idCols:['id'],ctx:r=>'sandbox-password:'+r.organisation_id+':'+r.seller_id+':'+r.subscription_id},
 {name:'seerr_instances',keyset:'media',column:'credential_box',select:'SELECT organisation_id,server_id,credential_box AS box FROM seerr_instances',update:'UPDATE seerr_instances SET credential_box=$1 WHERE organisation_id=$2 AND server_id=$3',idCols:['organisation_id','server_id'],ctx:r=>'seerr:'+r.organisation_id+':'+r.server_id},
 {name:'notification_channels',keyset:'auth',column:'credential_box',select:'SELECT organisation_id,seller_id,id,credential_box AS box FROM notification_channels',update:'UPDATE notification_channels SET credential_box=$1 WHERE organisation_id=$2 AND seller_id=$3 AND id=$4',idCols:['organisation_id','seller_id','id'],ctx:r=>'notification:'+r.organisation_id+':'+r.seller_id+':'+r.id},
 {name:'paypal_sandbox_credentials',keyset:'auth',column:'credential_box',select:'SELECT organisation_id,seller_id,merchant_id,credential_box AS box FROM paypal_sandbox_credentials',update:'UPDATE paypal_sandbox_credentials SET credential_box=$1 WHERE organisation_id=$2 AND seller_id=$3 AND merchant_id=$4',idCols:['organisation_id','seller_id','merchant_id'],ctx:r=>'paypal:'+r.organisation_id+':'+r.seller_id+':'+r.merchant_id},
 {name:'seller_smtp',keyset:'auth',column:'credential_box',select:'SELECT organisation_id,seller_id,credential_box AS box FROM seller_smtp',update:'UPDATE seller_smtp SET credential_box=$1 WHERE organisation_id=$2 AND seller_id=$3',idCols:['organisation_id','seller_id'],ctx:r=>'seller-smtp:'+r.organisation_id+':'+r.seller_id},
 {name:'user_totp',keyset:'auth',column:'secret_box',select:'SELECT user_id,secret_box AS box FROM user_totp',update:'UPDATE user_totp SET secret_box=$1 WHERE user_id=$2',idCols:['user_id'],ctx:r=>'totp:'+r.user_id},
 {name:'user_totp_setup',keyset:'auth',column:'secret_box',select:'SELECT user_id,secret_box AS box FROM user_totp_setup',update:'UPDATE user_totp_setup SET secret_box=$1 WHERE user_id=$2',idCols:['user_id'],ctx:r=>'totp:'+r.user_id},
 {name:'password_reset_requests',keyset:'auth',column:'token_box',select:'SELECT user_id,token_box AS box FROM password_reset_requests WHERE token_box IS NOT NULL',update:'UPDATE password_reset_requests SET token_box=$1 WHERE user_id=$2',idCols:['user_id'],ctx:r=>'password-reset:'+r.user_id},
];
const hex=/^[a-f0-9]{64}$/i;
function tryDecrypt(box:string,key:string,ctx:string){try{return decryptCredential(box,key,ctx);}catch{return null;}}
export async function rotateKeys(cfg:RotationConfig){
 for(const k of [cfg.media,cfg.auth])if(k&&(!hex.test(k.old)||!hex.test(k.next)||k.old.toLowerCase()===k.next.toLowerCase()))throw Error('invalid_rotation_keys');
 if(!cfg.media&&!cfg.auth)throw Error('invalid_rotation_keys');
 const c=await pool.connect();const report:{table:string;rotated:number;alreadyNew:number}[]=[];
 try{await c.query('BEGIN');await c.query('SELECT pg_advisory_xact_lock(183761450)');
  for(const t of targets){const keys=cfg[t.keyset];if(!keys)continue;
   const rows=(await c.query(t.select+' FOR UPDATE')).rows;let rotated=0,already=0;
   for(const r of rows){const ctx=t.ctx(r);const plain=tryDecrypt(r.box,keys.old,ctx);
    if(plain===null){if(tryDecrypt(r.box,keys.next,ctx)!==null){already++;continue;}throw Error('rotation_blocked:'+t.name+':'+t.idCols.map(k=>r[k]).join('/'));}
    const next=encryptCredential(plain,keys.next,ctx);if(tryDecrypt(next,keys.next,ctx)!==plain)throw Error('rotation_verify_failed:'+t.name);
    await c.query(t.update,[next,...t.idCols.map(k=>r[k])]);rotated++;}
   report.push({table:t.name,rotated,alreadyNew:already});}
  if(cfg.apply)await c.query('COMMIT');else await c.query('ROLLBACK');
 }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 return report;
}
