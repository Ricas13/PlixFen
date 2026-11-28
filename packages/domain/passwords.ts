import {randomBytes,scrypt,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
const derive=promisify(scrypt);
export function validPassword(p:string){return p.length>=16&&Buffer.byteLength(p)<=256;}
export async function hashPassword(p:string){if(!validPassword(p))throw new Error('Password must be 16–256 bytes');const salt=randomBytes(16);const hash=await derive(p,salt,64) as Buffer;return salt.toString('hex')+':'+hash.toString('hex');}
export async function verifyPassword(p:string,stored:string){if(Buffer.byteLength(p)>256||!/^([0-9a-f]{32}):([0-9a-f]{128})$/.test(stored))return false;const [salt,hash]=stored.split(':');const candidate=await derive(p,Buffer.from(salt!,'hex'),64) as Buffer;return timingSafeEqual(candidate,Buffer.from(hash!,'hex'));}
export const token=()=>randomBytes(32).toString('hex');
export const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
