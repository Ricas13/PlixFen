import test from 'node:test';import assert from 'node:assert/strict';import {base32Encode,base32Decode,totpAt,verifyTotp,generateRecoveryCodes,normalizeRecoveryCode} from '../packages/domain/totp.ts';
const secret=base32Encode(Buffer.from('12345678901234567890'));
test('RFC 6238 SHA1 test vector reduced to six digits',()=>assert.equal(totpAt(secret,1),'287082'));
test('base32 roundtrip',()=>assert.equal(base32Decode(secret).toString(),'12345678901234567890'));
test('TOTP window and replay protection',()=>{assert.equal(verifyTotp(secret,'287082',59000,0),1);assert.equal(verifyTotp(secret,'287082',59000,1),null);assert.equal(verifyTotp(secret,'287082',150000,0),null);});
test('recovery codes are high entropy and independently normalized',()=>{const codes=generateRecoveryCodes();assert.equal(codes.length,8);assert.equal(new Set(codes).size,8);assert.match(normalizeRecoveryCode(codes[0]!)!,/^[A-F0-9]{24}$/);assert.equal(normalizeRecoveryCode('123456'),null);});
