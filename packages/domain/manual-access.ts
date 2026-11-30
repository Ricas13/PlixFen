// Manual access: free days, payments recorded by hand, and customers imported with an existing expiry date.
import {parseAmount} from './expenses.ts';
export const kinds=['comp','payment'] as const;
export type GrantKind=typeof kinds[number]|'import';
export const methods=['cash','bank_transfer','crypto','other'] as const;
export type Method=typeof methods[number];
export const methodLabel:Record<Method,string>={cash:'Cash',bank_transfer:'Bank transfer',crypto:'Crypto',other:'Other'};
export const kindLabel:Record<GrantKind,string>={comp:'Free access',payment:'Manual payment',import:'Imported'};
export const isMethod=(m:string):m is Method=>(methods as readonly string[]).includes(m);
export const isKind=(k:string):k is typeof kinds[number]=>(kinds as readonly string[]).includes(k);
export const MAX_DAYS=3650;
export function parseDays(input:string):number{
 const t=input.trim();if(!/^\d{1,4}$/.test(t))throw Error('invalid_days');const n=Number(t);if(n<1||n>MAX_DAYS)throw Error('invalid_days');return n;
}
export {parseAmount};
// Days from "now" until an expiry date (end of that day, UTC). Past or missing dates mean "no access".
export function daysUntil(expires:string,now=new Date()):number{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(expires))throw Error('invalid_date');const d=new Date(expires+'T23:59:59Z');
 if(Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==expires)throw Error('invalid_date');
 return Math.ceil((d.getTime()-now.getTime())/86400000);
}
// How a grant moves a subscription's end: it continues from the current end when that is still in the future, otherwise from now.
export const grantWindow=(currentEnd:Date|null,days:number,now=new Date())=>{const start=currentEnd&&currentEnd.getTime()>now.getTime()?currentEnd:now;return {start,end:new Date(start.getTime()+days*86400000)};};
