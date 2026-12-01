import {createHmac,timingSafeEqual} from 'node:crypto';
export const SEGMENTS={all:'Everyone',active:'Customers with access now',lapsed:'Customers whose access has ended',never:'Sign-ups who never bought a plan'} as const;
export type Segment=keyof typeof SEGMENTS;
export const MAX_RECIPIENTS=2000,MAX_PER_DAY=3,MAX_TEMPLATES=20;
const control=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
export function validateMessage(i:{subject:string;body:string}){
 const subject=String(i.subject).trim(),body=String(i.body).replace(/\r\n/g,'\n').trim();
 if(!subject||subject.length>150||/[\r\n\x00-\x1f\x7f]/.test(subject))throw Error('invalid_message');
 if(!body||body.length>5000||control.test(body))throw Error('invalid_message');
 return {subject,body};
}
export const isSegment=(s:string):s is Segment=>Object.hasOwn(SEGMENTS,s);
// {{name}} is the only placeholder; anything else in double braces is removed rather than guessed at.
export function render(body:string,vars:{name:string}){return body.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi,(_m,k:string)=>k.toLowerCase()==='name'?(vars.name||'there'):'');}
export function footer(sellerName:string,unsubscribeUrl:string){return '\n\n--\nYou are receiving this because you have an account with '+(sellerName||'this seller')+'.\nStop these emails: '+unsubscribeUrl+'\n';}
const mac=(key:string,org:string,seller:string,email:string)=>createHmac('sha256',key).update('unsubscribe\n'+org+'\n'+seller+'\n'+email.toLowerCase()).digest('hex');
export const unsubscribeToken=(key:string,org:string,seller:string,email:string)=>Buffer.from(JSON.stringify([org,seller,email.toLowerCase()])).toString('base64url')+'.'+mac(key,org,seller,email);
export function readUnsubscribeToken(key:string,token:string){
 const [b,m]=String(token).split('.');if(!b||!m||b.length>600||!/^[0-9a-f]{64}$/.test(m))return null;
 try{const [org,seller,email]=JSON.parse(Buffer.from(b,'base64url').toString());if([org,seller,email].some(x=>typeof x!=='string'))return null;
  const want=Buffer.from(mac(key,org,seller,email)),got=Buffer.from(m);return want.length===got.length&&timingSafeEqual(want,got)?{org:org as string,seller:seller as string,email:email as string}:null;}catch{return null;}
}
