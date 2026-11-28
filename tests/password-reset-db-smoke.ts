import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {pool,migrate} from '../packages/db/connection.ts';import {hashPassword,verifyPassword} from '../packages/domain/passwords.ts';
import {requestPasswordReset,deliverPasswordResets,redeemPasswordReset,changePassword} from '../packages/db/password-reset.ts';
import {beginTotp,confirmTotp,securityStatus} from '../packages/db/mfa.ts';import {totpAt} from '../packages/domain/totp.ts';
process.env.ENABLE_PASSWORD_RESET='true';process.env.PUBLIC_ORIGIN='https://plixfen.example.test';process.env.AUTH_ENCRYPTION_KEY='a'.repeat(64);process.env.SMTP_HOST='smtp.example.test';process.env.SMTP_FROM='security@example.test';
await migrate();const id=randomUUID(),email=id+'@example.test',password='old-password-fixture-1234',next='new-password-fixture-1234';
try{
 await pool.query('INSERT INTO users(id,email,password_hash) VALUES($1,$2,$3)',[id,email,await hashPassword(password)]);
 const secret=await beginTotp(id,password),now=Date.now();const codes=await confirmTotp(id,totpAt(secret,Math.floor(now/30000)),now);
 await requestPasswordReset('missing@example.test');await requestPasswordReset(email);await requestPasswordReset(email);
 let raw='',sent=0;await deliverPasswordResets(async(to,url)=>{assert.equal(to,email);raw=new URL(url).searchParams.get('token')!;sent++;});assert.equal(sent,1);
 const stored=await pool.query('SELECT token_box,token_hash FROM password_reset_requests WHERE user_id=$1',[id]);assert.equal(stored.rows[0].token_box,null);assert.notEqual(stored.rows[0].token_hash,raw);
 await redeemPasswordReset(raw,next);await assert.rejects(redeemPasswordReset(raw,password),/invalid_reset/);
 assert.equal((await securityStatus(id)).enabled,true);
 assert.equal(await verifyPassword(next,(await pool.query('SELECT password_hash FROM users WHERE id=$1',[id])).rows[0].password_hash),true);
 await assert.rejects(changePassword(id,next,password,''),/invalid_otp/);await changePassword(id,next,password,codes[0]!);
 assert.equal(await verifyPassword(password,(await pool.query('SELECT password_hash FROM users WHERE id=$1',[id])).rows[0].password_hash),true);
 console.log('Password recovery and retained MFA checks passed');
}finally{await pool.end();}
