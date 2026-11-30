import {pool} from '../../packages/db/connection.ts';
import {rotateKeys} from '../../packages/db/key-rotation.ts';
import {setKeyFingerprints} from '../../packages/db/key-fingerprint.ts';
// Usage (owner or system credentials, application stopped or idle):
//   OLD_MEDIA_ENCRYPTION_KEY=.. NEW_MEDIA_ENCRYPTION_KEY=.. OLD_AUTH_ENCRYPTION_KEY=.. NEW_AUTH_ENCRYPTION_KEY=.. node --experimental-strip-types apps/migrate/rotate-keys.ts [--apply]
// Without --apply this is a dry run: every secret is decrypted and re-encrypted, then the transaction is rolled back.
const e=process.env,apply=process.argv.includes('--apply');
const pair=(a?:string,b?:string)=>a||b?{old:a??'',next:b??''}:undefined;
try{
 const report=await rotateKeys({media:pair(e.OLD_MEDIA_ENCRYPTION_KEY,e.NEW_MEDIA_ENCRYPTION_KEY),auth:pair(e.OLD_AUTH_ENCRYPTION_KEY,e.NEW_AUTH_ENCRYPTION_KEY),apply});
 for(const r of report)console.log(r.table.padEnd(28),'rotated',r.rotated,'already-new',r.alreadyNew);

 if(apply)await setKeyFingerprints({media:e.NEW_MEDIA_ENCRYPTION_KEY,auth:e.NEW_AUTH_ENCRYPTION_KEY});
 console.log(apply?'Applied. Now set the NEW keys in the environment and restart app and worker.':'Dry run only: nothing was changed. Re-run with --apply.');
}catch(err){console.error('Key rotation aborted; nothing was changed:',err instanceof Error?err.message:'unknown error');process.exitCode=1;}finally{await pool.end();}
