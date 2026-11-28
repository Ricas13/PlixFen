import {DomainError,type PlanVersion,type MediaServer,eligibleServers} from './catalogue.ts';
export type Override = Readonly<{id:string; startsAt:number; endsAt:number|null; streams?:number; libraryGroups?:readonly string[]}>;
export function effectiveEntitlements(plan:PlanVersion,overrides:readonly Override[],at:number){
 const active=overrides.filter(o=>o.startsAt<=at&&(o.endsAt===null||at<o.endsAt));
 if(active.filter(o=>o.streams!==undefined).length>1||active.filter(o=>o.libraryGroups!==undefined).length>1)throw new DomainError('overlapping_overrides');
 const streams=active.find(o=>o.streams!==undefined)?.streams??plan.streams;const libraryGroups=active.find(o=>o.libraryGroups!==undefined)?.libraryGroups??plan.libraryGroups;
 if(!Number.isSafeInteger(streams)||streams<1)throw new DomainError('invalid_stream_count');return {streams,libraryGroups:[...libraryGroups]};
}
export function migrationPreview(plan:PlanVersion,overrides:readonly Override[],at:number,source:MediaServer,destination:MediaServer){
 if(source.organisationId!==plan.organisationId||destination.organisationId!==plan.organisationId||source.provider!==plan.provider||destination.provider!==plan.provider||source.id===destination.id)return {eligible:false,reason:'incompatible_server'} as const;
 const effective=effectiveEntitlements(plan,overrides,at);const targetPlan={...plan,...effective};
 if(!eligibleServers(targetPlan,[destination]).length)return {eligible:false,reason:'missing_entitlement_or_eligibility'} as const;
 return {eligible:true,policy:{streams:effective.streams,libraryIds:effective.libraryGroups.map(g=>destination.libraryMappings[g]!)}} as const;
}
