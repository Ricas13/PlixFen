// Guided onboarding definitions. Steps are static copy plus where to go and what to highlight; whether a step is complete is
// derived from real data (see packages/db/onboarding.ts), so the guide never claims progress that did not happen.
export type Tour='admin'|'reseller'|'customer';
export type StepDef={id:string;title:string;body:string;href:string;selector:string;manual?:boolean;optional?:boolean};
const security:StepDef={id:'security',title:'Secure your account',body:'Add an authenticator app so a stolen password is not enough to sign in. You can skip this now and do it later.',href:'/security',selector:'form[action="/security/setup"],main',optional:true};
const payments:StepDef={id:'payments',title:'Connect a payment account',body:'Customers pay your own Stripe or PayPal account, so payments go straight to you. PlixFen never holds your money. Connect one here.',href:'/payments',selector:'main section,main .card,main'};
const plan:StepDef={id:'plan',title:'Create your first plan',body:'Name it, pick the provider, price, duration and simultaneous streams, then choose the servers and libraries it includes. It starts as a draft.',href:'/plans',selector:'form[action="/plans"]'};
const publish:StepDef={id:'publish',title:'Publish a plan to your storefront',body:'Choose a draft and publish it. Only plans on servers with verified capabilities can be listed, so customers never see something you cannot deliver.',href:'/plans',selector:'form[action="/plans/publish"]'};
const storefront:StepDef={id:'storefront',title:'Brand your storefront',body:'Set your storefront name, logo and accent colour. This is what customers see when they choose a plan.',href:'/storefront',selector:'form[action="/storefront/branding"]'};
const customer:StepDef={id:'customer',title:'Invite your first customer',body:'Add a customer by name and email, then send them a one-time activation link. They can also register themselves if you enable public registration.',href:'/customers',selector:'form[action="/customers"],form[action="/invite"]'};
export const tours:Record<Tour,StepDef[]>={
 admin:[
  {id:'server',title:'Add your first media server',body:'Choose the media platform (Jellyfin, Plex, Emby or Silo) and the location customers will see, then add it. You can add more servers later.',href:'/servers',selector:'form[action="/servers"]'},
  {id:'connect',title:'Connect it with a scoped API key',body:'Enter the server address and a scoped API key so PlixFen can discover your libraries. The key is encrypted and only used for discovery and entitlements.',href:'/servers',selector:'form[action="/servers/connect"]'},
  {id:'library',title:'Create a library group',body:'Library groups are what plans sell, for example “Movies” or “4K”. Create the first one.',href:'/libraries',selector:'form[action="/libraries"]'},
  {id:'map',title:'Map the group to real libraries',body:'Tell PlixFen which discovered library on each server belongs to the group. Plans can only include groups that exist on their servers.',href:'/libraries',selector:'form[action="/libraries/map"]'},
  plan,publish,payments,storefront,customer,security],
 reseller:[
  {id:'wholesale',title:'Review your wholesale access',body:'This page shows what your administrator has granted you and your wholesale funding. Read it once so you know your limits; mark it done when you have.',href:'/wholesale',selector:'main',manual:true},
  payments,plan,publish,storefront,customer,security],
 customer:[
  {id:'plan',title:'Choose a plan',body:'Compare the plans, check the streams, libraries and locations, then pick the one that fits you.',href:'/shop',selector:'.plan,main'},
  {id:'access',title:'Check your access',body:'After payment your access is set up automatically. This page shows the status, your server details and any credentials.',href:'/',selector:'main',manual:true},
  {id:'notifications',title:'Choose how we contact you',body:'Decide whether you want email reminders for renewals and expiry. In-app notices are always shown.',href:'/inbox',selector:'.switch,main',manual:true,optional:true},
  security],
};
export function tourFor(role:string):Tour{return role==='admin'?'admin':role==='reseller'?'reseller':'customer';}
export function nextStep(steps:{id:string;done:boolean;skipped:boolean}[],after?:string){
 const open=steps.filter(s=>!s.done&&!s.skipped);if(!open.length)return null;
 if(after){const i=steps.findIndex(s=>s.id===after);const later=steps.slice(i+1).find(s=>!s.done&&!s.skipped);if(later)return later.id;}
 return open[0]!.id;
}
