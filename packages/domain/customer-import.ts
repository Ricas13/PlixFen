// Importing existing customers from a spreadsheet (pasted text). Pure parsing: every row is checked here and again, from scratch, on the server when the import runs.
import {daysUntil,MAX_DAYS} from './manual-access.ts';
export const MAX_ROWS=500,MAX_CHARS=100_000;
export type ImportRow={line:number;email:string;name:string;expires:string|null;error?:string;note?:string};
export type ParsedImport={rows:ImportRow[];fatal?:'empty'|'too_large'|'too_many_rows'|'no_email_column'};
const emailRe=/^[^\s@<>"'(),;:\\]+@[^\s@<>"'(),;:\\]+\.[^\s@<>"'(),;:\\]{2,}$/;
const aliases={email:['email','e-mail','email address','mail'],name:['name','full name','display name','customer','customer name'],expires:['expires','expiry','expiry date','expires on','end date','ends','valid until','paid until','renewal','renewal date','due date']};
function split(line:string,d:string){const out:string[]=[];let cur='',q=false;for(let i=0;i<line.length;i++){const ch=line[i]!;if(q){if(ch==='"'){if(line[i+1]==='"'){cur+='"';i++;}else q=false;}else cur+=ch;}else if(ch==='"'&&cur==='')q=true;else if(ch===d){out.push(cur);cur='';}else cur+=ch;}out.push(cur);return out.map(x=>x.trim());}
const count=(s:string,d:string)=>{let n=0,q=false;for(const ch of s){if(ch==='"')q=!q;else if(!q&&ch===d)n++;}return n;};
export function parseCustomerCsv(text:string,now=new Date()):ParsedImport{
 if(text.length>MAX_CHARS)return {rows:[],fatal:'too_large'};
 const lines=text.replace(/^﻿/,'').split(/\r\n|\n|\r/).map((l,i)=>({l,n:i+1})).filter(x=>x.l.trim()!=='');
 if(!lines.length)return {rows:[],fatal:'empty'};
 const first=lines[0]!.l;const d=[['\t',count(first,'\t')],[';',count(first,';')],[',',count(first,',')]].sort((a,b)=>(b[1] as number)-(a[1] as number))[0]![0] as string;
 const head=split(first,d).map(x=>x.toLowerCase());const isHeader=head.some(h=>Object.values(aliases).some(list=>list.includes(h)));
 const col={email:0,name:1,expires:2};
 if(isHeader){const find=(names:string[])=>head.findIndex(h=>names.includes(h));const e=find(aliases.email);if(e<0)return {rows:[],fatal:'no_email_column'};col.email=e;col.name=find(aliases.name);col.expires=find(aliases.expires);}
 const body=isHeader?lines.slice(1):lines;if(!body.length)return {rows:[],fatal:'empty'};if(body.length>MAX_ROWS)return {rows:[],fatal:'too_many_rows'};
 const seen=new Set<string>();const rows:ImportRow[]=[];
 for(const {l,n} of body){
  const cells=split(l,d);const email=(cells[col.email]??'').trim().toLowerCase();const rawName=col.name>=0?(cells[col.name]??''):'';const rawExp=col.expires>=0?(cells[col.expires]??'').trim():'';
  const name=rawName.replace(/[\u0000-\u001f\u007f<>]/g,' ').replace(/\s+/g,' ').trim().slice(0,100)||email.split('@')[0]!.slice(0,100);
  const row:ImportRow={line:n,email,name,expires:null};
  if(!email||email.length>254||!emailRe.test(email))row.error='Not a valid email address';
  else if(seen.has(email))row.error='Appears more than once in the file';
  else{seen.add(email);
   if(rawExp){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(rawExp))row.error='Use the date format YYYY-MM-DD (for example 2026-03-31)';
    else{try{const days=daysUntil(rawExp,now);if(days>MAX_DAYS)row.error='That date is too far ahead';else if(days<1)row.note='Already ended: added without access';else row.expires=rawExp;}catch{row.error='Not a real date';}}
   }else row.note='No end date: added without access';
  }
  rows.push(row);
 }
 return {rows};
}
export const summarise=(rows:ImportRow[])=>({total:rows.length,errors:rows.filter(r=>r.error).length,withAccess:rows.filter(r=>!r.error&&r.expires).length,withoutAccess:rows.filter(r=>!r.error&&!r.expires).length});
