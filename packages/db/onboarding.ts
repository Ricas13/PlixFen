import {pool} from './connection.ts';
import {tours,tourFor,nextStep,type StepDef} from '../domain/onboarding.ts';
type Scope={organisationId:string;sellerId:string;userId:string;role:string};
export type OnboardingStep=StepDef&{done:boolean;skipped:boolean;href:string};
export type Onboarding={tour:string;dismissed:boolean;steps:OnboardingStep[];doneCount:number;handled:number;total:number;next:string|null;complete:boolean};
// Whether each step has really happened, from the data itself (organisation/seller scoped).
async function derived(s:Scope,tour:string){
 const org=s.organisationId,seller=s.sellerId,q=async(sql:string,a:unknown[])=>Number((await pool.query(sql,a)).rows[0].n)>0;
 const d:Record<string,boolean>={};
 if(tour==='admin'){
  d.server=await q('SELECT count(*) AS n FROM media_servers WHERE organisation_id=$1',[org]);
  d.connect=await q('SELECT count(*) AS n FROM media_servers WHERE organisation_id=$1 AND encrypted_api_key IS NOT NULL',[org]);
  d.library=await q('SELECT count(*) AS n FROM library_groups WHERE organisation_id=$1',[org]);
  d.map=await q('SELECT count(*) AS n FROM library_mappings WHERE organisation_id=$1',[org]);
 }
 if(tour==='admin'||tour==='reseller'){
  d.plan=await q('SELECT count(*) AS n FROM plans WHERE organisation_id=$1 AND seller_id=$2',[org,seller]);
  d.publish=await q('SELECT count(*) AS n FROM plan_versions WHERE organisation_id=$1 AND seller_id=$2 AND published_at IS NOT NULL',[org,seller]);
  d.payments=await q("SELECT count(*) AS n FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND status='verified'",[org,seller]);
  d.storefront=await q('SELECT count(*) AS n FROM seller_branding WHERE organisation_id=$1 AND seller_id=$2',[org,seller]);
  d.customer=await q('SELECT count(*) AS n FROM customer_accounts WHERE organisation_id=$1 AND seller_id=$2',[org,seller]);
 }
 if(tour==='customer'){
  d.plan=await q("SELECT (SELECT count(*) FROM commercial_subscriptions cs JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(cs.organisation_id,cs.seller_id,cs.customer_id) WHERE cs.organisation_id=$1 AND cs.seller_id=$2 AND l.user_id=$3)+(SELECT count(*) FROM checkout_intents q JOIN customer_user_links l ON (l.organisation_id,l.seller_id,l.customer_id)=(q.organisation_id,q.seller_id,q.customer_id) WHERE q.organisation_id=$1 AND q.seller_id=$2 AND l.user_id=$3 AND q.state IN ('pending','settled')) AS n",[org,seller,s.userId]);
 }
 d.security=await q('SELECT count(*) AS n FROM user_totp WHERE user_id=$1',[s.userId]);
 return d;
}
export async function onboardingFor(s:Scope):Promise<Onboarding>{
 const tour=tourFor(s.role);
 const rows=(await pool.query('SELECT step,state FROM onboarding_state WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3',[s.organisationId,s.sellerId,s.userId])).rows as {step:string;state:string}[];
 const st=new Map(rows.map(r=>[r.step,r.state]));const auto=await derived(s,tour);
 const steps:OnboardingStep[]=tours[tour as keyof typeof tours].map(d=>({...d,href:d.href==='/shop'?'/shop/'+s.sellerId:d.href,done:Boolean(auto[d.id])||st.get(d.id)==='done',skipped:!auto[d.id]&&st.get(d.id)==='skipped'}));
 const doneCount=steps.filter(x=>x.done).length,handled=steps.filter(x=>x.done||x.skipped).length;
 return {tour,dismissed:st.get('*tour')==='dismissed',steps,doneCount,handled,total:steps.length,next:nextStep(steps),complete:handled===steps.length};
}
const valid=(tour:string,step:string)=>tours[tour as keyof typeof tours].some(x=>x.id===step);
async function put(s:Scope,step:string,state:string){await pool.query('INSERT INTO onboarding_state(organisation_id,seller_id,user_id,step,state) VALUES($1,$2,$3,$4,$5) ON CONFLICT(organisation_id,seller_id,user_id,step) DO UPDATE SET state=excluded.state,updated_at=now()',[s.organisationId,s.sellerId,s.userId,step,state]);}
export async function skipStep(s:Scope,step:string){if(!valid(tourFor(s.role),step))throw Error('invalid_step');await put(s,step,'skipped');}
// Only steps that cannot be detected from data may be marked done by hand.
export async function markStepDone(s:Scope,step:string){const d=tours[tourFor(s.role) as keyof typeof tours].find(x=>x.id===step);if(!d||!d.manual)throw Error('invalid_step');await put(s,step,'done');}
export async function dismissTour(s:Scope){await put(s,'*tour','dismissed');}
export async function restartTour(s:Scope){await pool.query('DELETE FROM onboarding_state WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3',[s.organisationId,s.sellerId,s.userId]);}
