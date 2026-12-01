// Guided onboarding definitions. Steps are static copy plus where to go and what to highlight; whether a step is complete is
// derived from real data (see packages/db/onboarding.ts), so the guide never claims progress that did not happen.
export type Tour='admin'|'reseller'|'customer';
export type StepDef={id:string;title:string;body:string;example:string;href:string;selector:string;manual?:boolean;optional?:boolean};
const security:StepDef={id:'security',title:'Secure your account',body:'Add an authenticator app so a stolen password is not enough to sign in. You can skip this now and do it later.',example:'Use an authenticator app such as Google Authenticator, Microsoft Authenticator or 1Password: enter the setup key, then type the 6-digit code it shows.',href:'/security',selector:'form[action="/security/setup"],main',optional:true};
const payments:StepDef={id:'payments',title:'Connect a payment account',body:'Customers pay your own Stripe or PayPal account, so payments go straight to you. PlixFen never holds your money. Connect one here.',example:'Press Connect, sign in to your own Stripe account and approve. Customer payments then go straight to you.',href:'/payments',selector:'main section,main .card,main'};
const plan:StepDef={id:'plan',title:'Create your first plan',body:'Name it, pick the provider, price, duration and simultaneous streams, then choose the servers and libraries it includes. It starts as a draft.',example:'Name: Standard HD. Provider: Jellyfin. Price: 600 (that is £6.00). Duration: 30 days. Streams: 2.',href:'/plans',selector:'form[action="/plans"]'};
const publish:StepDef={id:'publish',title:'Publish a plan to your storefront',body:'Choose a draft and publish it. Only plans on servers with verified capabilities can be listed, so customers never see something you cannot deliver.',example:'Pick the draft “Standard HD” and press Publish. It now appears on your storefront.',href:'/plans',selector:'form[action="/plans/publish"]'};
const storefront:StepDef={id:'storefront',title:'Brand your storefront',body:'Set your storefront name, logo and accent colour. This is what customers see when they choose a plan.',example:'Name: “Joe’s Streaming”. Accent colour: #0a7d3b (green). Add a logo address if you have one.',href:'/storefront',selector:'form[action="/storefront/branding"]'};
const customer:StepDef={id:'customer',title:'Invite your first customer',body:'Add a customer by name and email, then send them a one-time activation link. They can also register themselves if you enable public registration.',example:'Name: Sam Carter. Email: sam@example.com. Then press Generate activation link and send it to Sam.',href:'/customers',selector:'form[action="/customers"],form[action="/invite"]'};
export const tours:Record<Tour,StepDef[]>={
 admin:[
  {id:'server',title:'Add your first media server',body:'Choose the media platform (Jellyfin, Plex, Emby or Silo) and the location customers will see, then add it. You can add more servers later.',example:'Platform: Jellyfin. Location: “London” (the name your customers will see). Then press Add.',href:'/servers',selector:'form[action="/servers"]'},
  {id:'connect',title:'Connect it with a scoped API key',body:'Enter the server address and a scoped API key so PlixFen can discover your libraries. The key is encrypted and only used for discovery and entitlements.',example:'Address: https://media.example.com:8096. API key: create one in your media server’s admin settings, name it “PlixFen”, and paste it here.',href:'/servers',selector:'form[action="/servers/connect"]'},
  {id:'library',title:'Create a library group',body:'Library groups are what plans sell, for example “Movies” or “4K”. Create the first one.',example:'Name it “Movies”. Other ideas: “4K Movies”, “TV Shows”, “Kids”, “Anime”.',href:'/libraries',selector:'form[action="/libraries"]'},
  {id:'map',title:'Map the group to real libraries',body:'Tell PlixFen which discovered library on each server belongs to the group. Plans can only include groups that exist on their servers.',example:'Group “Movies” on the London server → choose the library called “Films” from the list.',href:'/libraries',selector:'form[action="/libraries/map"]'},
  plan,publish,payments,storefront,customer,security],
 reseller:[
  {id:'wholesale',title:'Review your wholesale access',body:'This page shows what your administrator has granted you and your wholesale funding. Read it once so you know your limits; mark it done when you have.',example:'Look for “Customer limit” and “Authorised servers”. Those are the limits your administrator set for you.',href:'/wholesale',selector:'main',manual:true},
  payments,plan,publish,storefront,customer,security],
 customer:[
  {id:'plan',title:'Choose a plan',body:'Compare the plans, check the streams, libraries and locations, then pick the one that fits you.',example:'Compare “Standard HD” (2 streams, Movies + TV) with “Family 4K” (4 streams, 4K Movies) and pick the one that fits.',href:'/shop',selector:'.plan,main'},
  {id:'access',title:'Check your access',body:'After payment your access is set up automatically. This page shows the status, your server details and any credentials.',example:'You will see a status such as “Active until 12 Jan”, plus the server address and your username.',href:'/',selector:'main',manual:true},
  {id:'notifications',title:'Choose how we contact you',body:'Decide whether you want email reminders for renewals and expiry. In-app notices are always shown.',example:'Switch on “Email reminders” to get a note a few days before your plan renews or expires.',href:'/inbox',selector:'.switch,main',manual:true,optional:true},
  security],
};
export function tourFor(role:string):Tour{return role==='admin'?'admin':role==='reseller'?'reseller':'customer';}
export function nextStep(steps:{id:string;done:boolean;skipped:boolean}[],after?:string){
 const open=steps.filter(s=>!s.done&&!s.skipped);if(!open.length)return null;
 if(after){const i=steps.findIndex(s=>s.id===after);const later=steps.slice(i+1).find(s=>!s.done&&!s.skipped);if(later)return later.id;}
 return open[0]!.id;
}
