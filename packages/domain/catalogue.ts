import {minChargeMinor} from './currency.ts';
export type Provider = 'jellyfin'|'emby'|'plex'|'silo';
export type Role = 'admin'|'reseller'|'customer';
export type Actor = Readonly<{id:string; organisationId:string; sellerId:string; role:Role}>;
export type MediaServer = Readonly<{id:string; organisationId:string; provider:Provider; location:string; available:boolean; streamLimitVerified:boolean; libraryMappings:Readonly<Record<string,string>>}>;
export type Grant = Readonly<{organisationId:string; sellerId:string; serverIds:readonly string[]; libraryGroups:readonly string[]; maxStreams:number}>;
export type PlanVersion = Readonly<{id:string; organisationId:string; sellerId:string; name:string; provider:Provider; priceMinor:number; currency:string; durationDays:number; billing:'recurring'|'one_time'; streams:number; libraryGroups:readonly string[]; serverIds:readonly string[]; published:boolean}>;
export class DomainError extends Error { readonly code:string; constructor(code:string){super(code);this.code=code;} }
export function requireSeller(actor:Actor, resource:{organisationId:string;sellerId:string}):void {
  if(actor.organisationId!==resource.organisationId || actor.sellerId!==resource.sellerId || actor.role==='customer') throw new DomainError('not_found');
}
function positive(n:number){return Number.isSafeInteger(n)&&n>0;}
export function eligibleServers(plan:PlanVersion, servers:readonly MediaServer[]):MediaServer[]{
 return servers.filter(s=>s.organisationId===plan.organisationId && s.provider===plan.provider && s.available && s.streamLimitVerified && plan.serverIds.includes(s.id) && plan.libraryGroups.every(g=>Object.hasOwn(s.libraryMappings,g)&&Boolean(s.libraryMappings[g])));
}
export function validatePlan(actor:Actor, plan:PlanVersion, servers:readonly MediaServer[], grant?:Grant):void {
 requireSeller(actor,plan);
 if(plan.priceMinor!==0&&plan.priceMinor<minChargeMinor(plan.currency)) throw new DomainError('price_below_minimum');
 if(!plan.name.trim()||!Number.isSafeInteger(plan.priceMinor)||plan.priceMinor<0||!(/^[A-Z]{3}$/).test(plan.currency)||!positive(plan.durationDays)||!positive(plan.streams)||!plan.serverIds.length||new Set(plan.serverIds).size!==plan.serverIds.length||new Set(plan.libraryGroups).size!==plan.libraryGroups.length) throw new DomainError('invalid_plan');
 if(actor.role==='reseller'&&(!grant||grant.organisationId!==actor.organisationId||grant.sellerId!==actor.sellerId||!positive(grant.maxStreams)||plan.streams>grant.maxStreams||!plan.serverIds.every(id=>grant.serverIds.includes(id))||!plan.libraryGroups.every(id=>grant.libraryGroups.includes(id)))) throw new DomainError('forbidden_resources');
 if(!plan.serverIds.every(id=>servers.some(s=>s.id===id&&s.organisationId===plan.organisationId&&s.provider===plan.provider))) throw new DomainError('incompatible_server');
 if(plan.published&&!eligibleServers(plan,servers).length) throw new DomainError('capability_unverified');
}
export function publishPlan(actor:Actor, plan:PlanVersion, servers:readonly MediaServer[], grant?:Grant):PlanVersion {
 const copy={...plan,published:true,libraryGroups:Object.freeze([...plan.libraryGroups]),serverIds:Object.freeze([...plan.serverIds])};validatePlan(actor,copy,servers,grant);return Object.freeze(copy);
}
export function storefront(scope:{organisationId:string;sellerId:string},plans:readonly PlanVersion[],servers:readonly MediaServer[],grants:readonly Grant[],reseller:boolean){
 const result:Partial<Record<Provider,Array<{id:string;name:string;priceMinor:number;currency:string;durationDays:number;billing:PlanVersion['billing'];streams:number;libraryGroups:readonly string[];locations:{serverId:string;label:string}[]}>>>={};
 for(const p of plans){if(!p.published||p.organisationId!==scope.organisationId||p.sellerId!==scope.sellerId)continue;const grant=grants.find(g=>g.organisationId===scope.organisationId&&g.sellerId===scope.sellerId);try{validatePlan({...scope,id:'storefront',role:reseller?'reseller':'admin'},p,servers,grant);}catch{continue;}const locations=eligibleServers(p,servers).map(s=>({serverId:s.id,label:s.location}));if(!locations.length)continue;(result[p.provider]??=[]).push({id:p.id,name:p.name,priceMinor:p.priceMinor,currency:p.currency,durationDays:p.durationDays,billing:p.billing,streams:p.streams,libraryGroups:p.libraryGroups,locations});}return result;
}
