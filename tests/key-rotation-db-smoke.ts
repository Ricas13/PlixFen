import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {encryptCredential,decryptCredential} from '../packages/domain/media-discovery.ts';
// Key rotation is global by design, so this test runs in its own scratch database to be deterministic.
const scratch='plixfen_rotation_'+randomUUID().replaceAll('-','').slice(0,10);
const admin=new pg.Client({database:'postgres'});await admin.connect();await admin.query('CREATE DATABASE '+scratch);
process.env.PGDATABASE=scratch;
const {pool,migrate}=await import('../packages/db/connection.ts');const {rotateKeys}=await import('../packages/db/key-rotation.ts');
await migrate();
const R=()=>randomUUID(),org=R(),seller=R(),server=R(),user=R(),channel=R(),q=(s:string,a:unknown[]=[])=>pool.query(s,a);
const oM='1'.repeat(64),nM='2'.repeat(64),oA='3'.repeat(64),nA='4'.repeat(64);
try{
 await q('INSERT INTO organisations VALUES($1,$2)',[org,'Rotation']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[user,user+'@example.test']);
 await q("INSERT INTO media_servers(organisation_id,id,provider,location,encrypted_api_key) VALUES($1,$2,'silo','L',$3)",[org,server,encryptCredential('media-api-secret',oM,org+':'+server)]);
 await q("INSERT INTO notification_channels(organisation_id,seller_id,id,kind,credential_box) VALUES($1,$2,$3,'discord',$4)",[org,seller,channel,encryptCredential('{"kind":"discord"}',oA,'notification:'+org+':'+seller+':'+channel)]);
 await q('INSERT INTO user_totp(user_id,secret_box,last_counter) VALUES($1,$2,0)',[user,encryptCredential('TOTPSECRET',oA,'totp:'+user)]).catch(async()=>{await q('INSERT INTO user_totp(user_id,secret_box) VALUES($1,$2)',[user,encryptCredential('TOTPSECRET',oA,'totp:'+user)]);});
 const media=async()=>(await q('SELECT encrypted_api_key AS b FROM media_servers WHERE id=$1',[server])).rows[0].b as string;
 const mine=(rows:any[],t:string)=>rows.find(r=>r.table===t)!;
 // Invalid configurations are refused.
 await assert.rejects(rotateKeys({apply:true}),/invalid_rotation_keys/);await assert.rejects(rotateKeys({media:{old:oM,next:oM},apply:true}),/invalid_rotation_keys/);await assert.rejects(rotateKeys({media:{old:'short',next:nM},apply:true}),/invalid_rotation_keys/);
 // Dry run changes nothing.
 const before=await media();const dry=await rotateKeys({media:{old:oM,next:nM},auth:{old:oA,next:nA},apply:false});assert.equal(mine(dry,'media_servers').rotated>=1,true);assert.equal(await media(),before);
 // A wrong old key aborts everything, leaving every table untouched (all-or-nothing).
 await assert.rejects(rotateKeys({media:{old:oM,next:nM},auth:{old:'9'.repeat(64),next:nA},apply:true}),/rotation_blocked:/);assert.equal(await media(),before);
 // Apply rotates under the new keys, preserving plaintext and context binding.
 await rotateKeys({media:{old:oM,next:nM},auth:{old:oA,next:nA},apply:true});
 const rotatedBox=await media();assert.equal(decryptCredential(rotatedBox,nM,org+':'+server),'media-api-secret');assert.throws(()=>decryptCredential(rotatedBox,oM,org+':'+server),'old key no longer decrypts');
 assert.equal(decryptCredential((await q('SELECT credential_box AS b FROM notification_channels WHERE id=$1',[channel])).rows[0].b,nA,'notification:'+org+':'+seller+':'+channel),'{"kind":"discord"}');
 assert.equal(decryptCredential((await q('SELECT secret_box AS b FROM user_totp WHERE user_id=$1',[user])).rows[0].b,nA,'totp:'+user),'TOTPSECRET');
 assert.throws(()=>decryptCredential(rotatedBox,nM,'wrong:context'),'secrets stay bound to their context');
 // Re-running is idempotent: rows already under the new key are skipped, not failed.
 const again=await rotateKeys({media:{old:oM,next:nM},auth:{old:oA,next:nA},apply:true});assert.equal(mine(again,'media_servers').rotated,0);assert.ok(mine(again,'media_servers').alreadyNew>=1);
 console.log('Key rotation: dry run, all-or-nothing abort, context-bound re-encryption and idempotency verified');
}finally{
 // pool.end() can resolve before the server has seen the last client leave; dropping the database with FORCE in that
 // window terminates it and node-postgres surfaces 57P01 as an unhandled error. Wait for the close and ignore only that code.
 process.on('uncaughtException',(e:any)=>{if(e?.code!=='57P01')throw e;});
 await pool.end();await new Promise(r=>setTimeout(r,500));
 await admin.query('DROP DATABASE IF EXISTS '+scratch+' WITH (FORCE)');await admin.end();}
