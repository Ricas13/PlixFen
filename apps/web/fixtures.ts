import {publishPlan,storefront,type Actor,type MediaServer,type PlanVersion} from '../../packages/domain/catalogue.ts';
export const actor:Actor={id:'demo-admin',organisationId:'demo-org',sellerId:'demo-seller',role:'admin'};
export const servers:MediaServer[]=[
{id:'demo-la',organisationId:actor.organisationId,provider:'jellyfin',location:'Los Angeles, US',available:true,streamLimitVerified:true,libraryMappings:{Movies:'la-movies','TV Shows':'la-tv','4K Movies':'la-4k'}},
{id:'demo-dubai',organisationId:actor.organisationId,provider:'jellyfin',location:'Dubai, UAE',available:true,streamLimitVerified:true,libraryMappings:{Movies:'dubai-movies','TV Shows':'dubai-tv'}},
{id:'demo-silo',organisationId:actor.organisationId,provider:'silo',location:'London, UK',available:true,streamLimitVerified:true,libraryMappings:{Movies:'ldn-movies','TV Shows':'ldn-tv'}}];
const base:PlanVersion={id:'demo-standard',organisationId:actor.organisationId,sellerId:actor.sellerId,name:'Essential',provider:'jellyfin',priceMinor:400,currency:'GBP',durationDays:30,billing:'recurring',streams:2,libraryGroups:['Movies','TV Shows'],serverIds:['demo-la','demo-dubai'],published:false};
export const plans=[publishPlan(actor,base,servers),publishPlan(actor,{...base,id:'demo-premium',name:'Premium',priceMinor:600,libraryGroups:[...base.libraryGroups,'4K Movies']},servers),publishPlan(actor,{...base,id:'demo-family',name:'Family',priceMinor:1000,streams:4,libraryGroups:[...base.libraryGroups,'4K Movies']},servers),publishPlan(actor,{...base,id:'demo-silo-standard',name:'Standard',provider:'silo',priceMinor:500,serverIds:['demo-silo']},servers)];
export const catalogue=storefront(actor,plans,servers,[],false);
