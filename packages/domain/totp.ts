import {createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(input:Buffer){let value=0,bits=0,out='';for(const b of input){value=(value<<8)|b;bits+=8;while(bits>=5){out+=alphabet[(value>>>(bits-5))&31];bits-=5;}}if(bits)out+=alphabet[(value<<(5-bits))&31];return out;}
export function base32Decode(input:string){if(!/^[A-Z2-7]+$/.test(input))throw Error('invalid_totp_secret');let value=0,bits=0;const out:number[]=[];for(const c of input){value=(value<<5)|alphabet.indexOf(c);bits+=5;if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}}return Buffer.from(out);}
export const newTotpSecret=()=>base32Encode(randomBytes(20));
export function totpAt(secret:string,counter:number){if(!Number.isSafeInteger(counter)||counter<0)throw Error('invalid_totp_counter');const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(counter));const h=createHmac('sha1',base32Decode(secret)).update(b).digest();const offset=h[h.length-1]!&15;return ((h.readUInt32BE(offset)&0x7fffffff)%1000000).toString().padStart(6,'0');}
export function verifyTotp(secret:string,code:string,nowMs:number,lastCounter:number){if(!/^\d{6}$/.test(code))return null;const c=Math.floor(nowMs/30000);for(const counter of [c,c-1,c+1]){if(counter<=lastCounter||counter<0)continue;if(timingSafeEqual(Buffer.from(totpAt(secret,counter)),Buffer.from(code)))return counter;}return null;}
export function generateRecoveryCodes(count=8){return Array.from({length:count},()=>randomBytes(12).toString('hex').toUpperCase().match(/.{6}/g)!.join('-'));}
export function normalizeRecoveryCode(code:string){const normalized=code.trim().toUpperCase().replaceAll('-','');return /^[A-F0-9]{24}$/.test(normalized)?normalized:null;}
