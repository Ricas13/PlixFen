import {quoteUnits} from './credits.ts';
type Fixed={mode:'fixed';durationDays:number;streams:number;libraryGroups:string[];units:string};
type Formula={mode:'formula';durationDays:number;includedStreams:number;baseUnits:string;extraStreamUnits:string;libraryUnits:Record<string,string>};
export type Rule=Fixed|Formula;
const int=(n:unknown)=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0&&n<=100000;
const units=(s:unknown)=>{if(typeof s!=='string'||!/^\d{1,15}$/.test(s))throw Error('invalid_rate');return BigInt(s);};
function groupKey(groups:readonly string[]){if(!Array.isArray(groups)||groups.some(g=>typeof g!=='string'||!g||g.length>120)||new Set(groups).size!==groups.length)throw Error('invalid_rate');return JSON.stringify([...groups].sort());}
export function normalizeRule(input:unknown):Rule{
 if(!input||typeof input!=='object')throw Error('invalid_rate');const r=input as Record<string,any>;
 if(!int(r.durationDays))throw Error('invalid_rate');
 if(r.mode==='fixed'){if(!int(r.streams))throw Error('invalid_rate');groupKey(r.libraryGroups);return {mode:'fixed',durationDays:r.durationDays,streams:r.streams,libraryGroups:[...r.libraryGroups].sort(),units:units(r.units).toString()};}
 if(r.mode==='formula'){if(!int(r.includedStreams)||!r.libraryUnits||typeof r.libraryUnits!=='object'||Array.isArray(r.libraryUnits))throw Error('invalid_rate');const keys=Object.keys(r.libraryUnits);groupKey(keys);return {mode:'formula',durationDays:r.durationDays,includedStreams:r.includedStreams,baseUnits:units(r.baseUnits).toString(),extraStreamUnits:units(r.extraStreamUnits).toString(),libraryUnits:Object.fromEntries(keys.map(k=>[k,units(r.libraryUnits[k]).toString()]))};}
 throw Error('invalid_rate');
}
function identity(r:Rule){return r.mode==='fixed'?'fixed:'+r.durationDays+':'+r.streams+':'+groupKey(r.libraryGroups):'formula:'+r.durationDays;}
export function mergeRule(pricing:unknown,input:unknown){
 const rule=normalizeRule(input);const raw=pricing as {rules?:unknown[]}|null;
 if(raw!==null&&(!raw||!Array.isArray(raw.rules)))throw Error('invalid_rate');
 const existing=(raw?.rules??[]).map(normalizeRule);const rules=[...existing.filter(r=>identity(r)!==identity(rule)),rule];if(rules.length>500)throw Error('invalid_rate');return {rules};
}
export function quoteWholesale(pricing:unknown,streams:number,libraries:readonly string[],durationDays:number):bigint{
 const p=pricing as {rules?:unknown[]}|null;if(!p||!Array.isArray(p.rules)||!int(streams)||!int(durationDays))throw Error('invalid_rate');const key=groupKey(libraries);
 const rules=p.rules.map(normalizeRule);
 const exact=rules.filter((r):r is Fixed=>r.mode==='fixed'&&r.durationDays===durationDays&&r.streams===streams&&groupKey(r.libraryGroups)===key);
 if(exact.length>1)throw Error('ambiguous_rate');if(exact.length===1)return units(exact[0]!.units);
 const formula=rules.filter((r):r is Formula=>r.mode==='formula'&&r.durationDays===durationDays);
 if(formula.length!==1)throw Error('rate_unconfigured');const r=formula[0]!;
 return quoteUnits({mode:'formula',baseUnits:units(r.baseUnits),includedStreams:r.includedStreams,extraStreamUnits:units(r.extraStreamUnits),libraryUnits:Object.fromEntries(Object.entries(r.libraryUnits).map(([k,v])=>[k,units(v)]))},streams,libraries);
}
