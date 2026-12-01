// One free trial per person, not per account: addresses that differ only by a +tag, dots (Gmail) or case count as the same person.
const SAME_AS_GMAIL=new Set(['gmail.com','googlemail.com']);
export function emailKey(email:string):string{
 const e=String(email).trim().toLowerCase();const at=e.lastIndexOf('@');if(at<1||at===e.length-1)return e;
 let local=e.slice(0,at),domain=e.slice(at+1);
 const plus=local.indexOf('+');if(plus>0)local=local.slice(0,plus);
 if(SAME_AS_GMAIL.has(domain)){local=local.replaceAll('.','');domain='gmail.com';}
 return local+'@'+domain;
}
