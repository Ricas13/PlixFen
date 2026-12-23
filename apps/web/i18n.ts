import {rows} from './translations.ts';
// Customer-facing pages in other languages. Pages are written once, in English; this replaces the words on the finished page. A sentence that has no translation stays in
// English, and nothing inside translate="no" (names, messages, plan titles) is ever touched. Staff pages are English only.
export const LANGS={en:'English',es:'Español',pt:'Português',fr:'Français',de:'Deutsch'} as const;
export type Lang=keyof typeof LANGS;
const ORDER:Lang[]=['es','pt','fr','de'];
export const isLang=(x:unknown):x is Lang=>typeof x==='string'&&Object.hasOwn(LANGS,x);
// The visitor's own choice wins; otherwise the first language of theirs that we have.
export function pickLang(chosen:string|undefined,accept:string|undefined):Lang{
 if(isLang(chosen))return chosen;
 const wanted=String(accept??'').slice(0,500).split(',').map((p,i)=>{const [tag='',...rest]=p.trim().toLowerCase().split(';');const q=Number(rest.find(r=>r.trim().startsWith('q='))?.trim().slice(2)??1);return {tag:tag.split('-')[0]!,q:Number.isFinite(q)?q:0,i};}).filter(x=>x.q>0).sort((a,b)=>b.q-a.q||a.i-b.i);
 for(const w of wanted)if(isLang(w.tag))return w.tag;return 'en';
}
const decode=(s:string)=>s.replace(/&(amp|lt|gt|quot|#39);/g,(_,n)=>({amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"} as Record<string,string>)[n]!);
const encode=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const norm=(s:string)=>s.replace(/\s+/g,' ').trim();
// A key such as "Until {0}" matches any text in that place and carries it over unchanged.
const exact=new Map<string,readonly string[]>(),patterns:{re:RegExp;out:readonly string[]}[]=[];
for(const [en,...out] of rows){if(!en.includes('{0}'))exact.set(en,out);else patterns.push({re:new RegExp('^'+en.split(/\{\d\}/).map(p=>p.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('(.+?)')+'$'),out});}
export function phrase(en:string,lang:Lang):string|undefined{
 const i=ORDER.indexOf(lang);if(i<0)return en;const hit=exact.get(en);if(hit)return hit[i];
 for(const p of patterns){const m=p.re.exec(en);if(m)return p.out[i]!.replace(/\{(\d)\}/g,(_,n)=>{const v=m[Number(n)+1]??'';return en.startsWith('Guided tour: ')?phrase(v,lang)??v:carry(v,lang);});}
 return undefined;
}
// Numbers, dates and codes such as "GBP 6.00" or "2026-01-05 10:00 UTC" need no translation; nor do email addresses and product names.
const hasWords=(s:string)=>/\p{L}{2}/u.test(s.replace(/\S+@\S+/g,'').replace(/\b(?:[A-Z]{3}|PlixFen|PayPal)\b/g,''));
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DAYS:Record<string,[string,string]>={es:['día','días'],pt:['dia','dias'],fr:['jour','jours'],de:['Tag','Tage']};
// A carried-over date or "7 days" is written in a form every language reads the same way, or in that language.
const carry=(v:string,lang:Lang)=>v.replace(/^(\d{2}) ([A-Z][a-z]{2}) (\d{4})$/,(m,d,mon,y)=>{const i=MONTHS.indexOf(mon);return i<0?m:y+'-'+String(i+1).padStart(2,'0')+'-'+d;}).replace(/^(\d+) days?$/,(m,n)=>{const w=DAYS[lang];return w?n+' '+w[n==='1'?0:1]:m;});
// "A · B · C" lines are translated piece by piece when the whole line is not known.
function text(raw:string,lang:Lang,miss?:(s:string)=>void){
 const plain=norm(decode(raw));if(!hasWords(plain))return raw;
 const lead=/^\s*/.exec(raw)![0],tail=/\s*$/.exec(raw)![0];
 const many=plain.includes(' · ');let out=many?exact.get(plain)?.[ORDER.indexOf(lang)]:phrase(plain,lang); // a pattern must not swallow the next part of the line
 if(out===undefined&&many)out=plain.split(' · ').map(p=>{const t=hasWords(p)?phrase(p,lang):p;if(t===undefined)miss?.(p);return t??p;}).join(' · ');
 else if(out===undefined){miss?.(plain);return raw;}
 return lead+encode(out!)+tail;
}
const VOID=new Set(['input','br','img','meta','link','hr','path','rect','circle','ellipse','line']),RAW=new Set(['script','style','textarea','pre','code']);
const TOKEN=/<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-z][a-z0-9]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>|[^<]+|</gi;
export function translatePage(html:string,lang:Lang,miss?:(s:string)=>void):string{
 if(lang==='en')return html;
 let skip:{tag:string;depth:number}|null=null;
 return html.replace(TOKEN,(m,close?:string,name?:string,attrs?:string)=>{
  if(name===undefined)return skip||m.startsWith('<')?m:text(m,lang,miss);
  const tag=name.toLowerCase();
  if(skip){if(tag===skip.tag&&!m.endsWith('/>')&&!VOID.has(tag)){skip.depth+=close?-1:1;if(skip.depth===0)skip=null;}return m;}
  if(close)return m;
  if(tag==='html')return m.replace('lang="en"','lang="'+lang+'"');
  if(/\stranslate="no"/.test(attrs??'')||RAW.has(tag)){if(!VOID.has(tag))skip={tag,depth:1};if(/\stranslate="no"/.test(attrs??''))return m;}
  return m.replace(/(\s(?:placeholder|aria-label|data-tip|title|alt|data-copy-label)=")([^"]+)(")/g,(_,a,v,z)=>a+text(v,lang,miss)+z);
 });
}
