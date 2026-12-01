// Certification harness: runs safe checks against REAL sandbox/test instances supplied by the operator and produces an
// evidence report. It reuses the production adapters (which are hard-wired to Stripe test mode and the PayPal sandbox),
// never accepts live keys, and never changes anything unless a mutation is explicitly enabled. A report is evidence for
// a human sign-off; it does not enable anything.
import {createHmac,randomUUID} from 'node:crypto';
import {verifyStripeTestMerchant,createStripeTestCheckout,parseStripeSettlement} from './stripe-checkout.ts';
import {paypalToken,verifyPayPalWebhookRegistration,createPayPalOrder,type PayPalCredentials} from './paypal.ts';
import {discoverMedia} from './media-discovery.ts';
import {listStreams,type StreamProvider} from './streams.ts';
import {verifySeerr,observeSeerr,readSeerrQuota} from './seerr.ts';
export type Status='pass'|'fail'|'skip'|'manual';
export type Check={id:string;title:string;status:Status;detail:string};
export type Report={target:string;startedAt:string;checks:Check[];ok:boolean};
export type Env=Record<string,string|undefined>;
export const targets=['stripe','paypal','jellyfin','emby','plex','silo','seerr'] as const;
export type Target=typeof targets[number];
// Never echo secrets: details are built from fixed strings and short identifiers only.
const safe=(e:unknown)=>e instanceof Error?e.message.replace(/[^a-z0-9_ .:-]/gi,'').slice(0,80):'error';
async function run(checks:Check[],id:string,title:string,fn:()=>Promise<string|void>){try{const d=await fn();checks.push({id,title,status:'pass',detail:d??'ok'});return true;}catch(e){checks.push({id,title,status:'fail',detail:safe(e)});return false;}}
const skip=(checks:Check[],id:string,title:string,why:string)=>checks.push({id,title,status:'skip',detail:why});
const manual=(checks:Check[],id:string,title:string,how:string)=>checks.push({id,title,status:'manual',detail:how});
export function refuseLiveKeys(env:Env){
 const bad=Object.entries(env).filter(([k,v])=>v&&(/^(sk|rk)_live_/.test(v)||(/PAYPAL/.test(k)&&/api-m\.paypal\.com|www\.paypal\.com/.test(v)))).map(([k])=>k);
 if(bad.length)throw Error('live_credentials_refused:'+bad.join(','));
}
const allowedFor=(env:Env)=>(env.MEDIA_ALLOWED_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean);

async function stripe(env:Env,f:typeof fetch,checks:Check[]){
 const key=env.CERTIFY_STRIPE_TEST_KEY,acct=env.CERTIFY_STRIPE_ACCOUNT,origin=env.CERTIFY_PUBLIC_ORIGIN,whsec=env.CERTIFY_STRIPE_WEBHOOK_SECRET;
 if(!key||!acct){skip(checks,'stripe.merchant','Connected test account is verified and can take charges','Set CERTIFY_STRIPE_TEST_KEY and CERTIFY_STRIPE_ACCOUNT.');}
 else{
 await run(checks,'stripe.merchant','Connected test account is verified and can take charges',async()=>{await verifyStripeTestMerchant(key,acct,f);return 'charges_enabled on '+acct;});
 if(env.CERTIFY_CREATE==='1'&&origin){
  await run(checks,'stripe.checkout','Hosted test Checkout Session is created on the connected account',async()=>{const s:any=await createStripeTestCheckout({key,account:acct,checkoutId:randomUUID(),name:'Certification test',amountMinor:500,currency:'GBP',publicOrigin:origin},f);return 'session created'+(s?.url&&String(s.url).startsWith('https://checkout.stripe.com/')?' with hosted URL':'');});
 }else skip(checks,'stripe.checkout','Hosted test Checkout Session is created on the connected account','Set CERTIFY_CREATE=1 and CERTIFY_PUBLIC_ORIGIN (https) to create one in test mode.');
 if(whsec){await run(checks,'stripe.signature','Webhook signature verification accepts valid and rejects tampered payloads',async()=>{
  const t=Math.floor(Date.now()/1000);const body=Buffer.from(JSON.stringify({id:'evt_cert',type:'checkout.session.completed',account:acct,livemode:false,data:{object:{id:'cs_test_cert',mode:'payment',livemode:false,payment_status:'paid',payment_intent:'pi_cert',amount_total:500,currency:'gbp',metadata:{plixfen_checkout:randomUUID()}}}}));
  const sig=(b:Buffer)=>'t='+t+',v1='+createHmac('sha256',whsec).update(t+'.').update(b).digest('hex');
  if(!parseStripeSettlement(body,sig(body),whsec,t))throw Error('valid_event_not_parsed');let rejected=false;try{parseStripeSettlement(Buffer.from(body.toString()+' '),sig(body),whsec,t);}catch{rejected=true;}if(!rejected)throw Error('tampered_payload_accepted');return 'valid accepted, tampered rejected';});}
 else skip(checks,'stripe.signature','Webhook signature verification','Set CERTIFY_STRIPE_WEBHOOK_SECRET.');
 }
 manual(checks,'stripe.pay','Pay the Checkout Session with test card 4242 4242 4242 4242 and observe exactly one settlement','Complete payment in the hosted page; confirm the payment appears once in the portal, replay the webhook (Stripe CLI or dashboard) and confirm no duplicate.');
 manual(checks,'stripe.refund','Refund the test payment and observe the refund recorded once','Issue a refund in the test dashboard; confirm the portal shows it and entitlement is reduced.');
 manual(checks,'stripe.recurring','Recurring: invoice paid, upgrade (prorated), scheduled downgrade, revert, failed payment (card 4000 0000 0000 0341)','Use a test clock; confirm each state in the portal matches Stripe.');
}
async function paypal(env:Env,f:typeof fetch,checks:Check[]){
 const c:PayPalCredentials={merchant:env.CERTIFY_PAYPAL_MERCHANT??'',client:env.CERTIFY_PAYPAL_CLIENT??'',secret:env.CERTIFY_PAYPAL_SECRET??'',webhook:env.CERTIFY_PAYPAL_WEBHOOK??''};
 let token='';
 const configured=Boolean(c.merchant&&c.client&&c.secret&&c.webhook);
 if(!configured)skip(checks,'paypal.token','Sandbox OAuth token is issued','Set CERTIFY_PAYPAL_MERCHANT, _CLIENT, _SECRET and _WEBHOOK (sandbox).');
 const authed=configured&&await run(checks,'paypal.token','Sandbox OAuth token is issued',async()=>{token=await paypalToken(c,f);return 'token issued';});
 if(authed){
 if(env.CERTIFY_PUBLIC_ORIGIN)await run(checks,'paypal.webhook','Webhook is registered for this origin and includes PAYMENT.CAPTURE.COMPLETED',async()=>{await verifyPayPalWebhookRegistration(c,token,env.CERTIFY_PUBLIC_ORIGIN!,f);return 'registration matches';});
 else skip(checks,'paypal.webhook','Webhook registration matches','Set CERTIFY_PUBLIC_ORIGIN.');
 if(env.CERTIFY_CREATE==='1'&&env.CERTIFY_PUBLIC_ORIGIN)await run(checks,'paypal.order','Sandbox order is created for the merchant',async()=>{await createPayPalOrder(c,{id:randomUUID(),amountMinor:500,currency:'GBP'},env.CERTIFY_PUBLIC_ORIGIN!,token,f);return 'order created';});
 else skip(checks,'paypal.order','Sandbox order is created for the merchant','Set CERTIFY_CREATE=1 and CERTIFY_PUBLIC_ORIGIN.');
 }
 manual(checks,'paypal.capture','Approve with a sandbox buyer; confirm capture settles once and webhook replay does not duplicate','Approve the order as the sandbox personal account and check the portal.');
 manual(checks,'paypal.recurring','Recurring: subscription approval, a billing cycle, cancel, failed payment','Use PayPal sandbox subscription simulation; confirm settlement only follows authenticated readback.');
 manual(checks,'paypal.plan_change','Plan change timing (needed before any plan-change feature is built)','Revise a sandbox subscription and record exactly when the new price bills; attach the evidence to the gate.');
}
async function media(p:StreamProvider,env:Env,f:typeof fetch,checks:Check[]){
 const P=p.toUpperCase();const url=env['CERTIFY_'+P+'_URL'],key=env['CERTIFY_'+P+'_KEY'];
 const allowed=allowedFor(env);
 if(!url||!key){skip(checks,p+'.discovery','Server identity and libraries are discovered','Set CERTIFY_'+P+'_URL and CERTIFY_'+P+'_KEY, and add the origin to MEDIA_ALLOWED_ORIGINS.');}
 else{
 await run(checks,p+'.discovery','Server identity and libraries are discovered',async()=>{const d=await discoverMedia(p,url,key,allowed,f);return d.libraries.length+' libraries';});
 if(p==='silo')skip(checks,p+'.sessions','Active sessions can be read','Silo documents no session API.');
 else await run(checks,p+'.sessions','Active sessions can be read (read-only)',async()=>{const s=await listStreams({provider:p,url,apiKey:key,allowedOrigins:allowed},f);return s.length+' active streams';});
 }
 if(p==='jellyfin'||p==='emby'){manual(checks,p+'.control','Pause, resume, message and stop a test playback from the portal','Start playback on a test client; use Live streams; confirm each action takes effect and is audited.');}
 if(p==='plex')manual(checks,'plex.terminate','Stop and message a test playback (terminates with the reason shown)','Requires Plex Pass; confirm the client shows the reason and the audit log records it.');
 manual(checks,p+'.account','Create or attach a test account, apply policy, confirm library restriction, suspend and restore','Use a dedicated test user; confirm the user sees only mapped libraries and cannot play when suspended.');
 if(p==='jellyfin')manual(checks,'jellyfin.watchdog','Concurrent-stream watchdog stops the newest excess session and records the limitation','Start N+1 sessions; confirm behaviour and that the plan page does not claim a hard limit.');
 if(p==='emby')manual(checks,'emby.staged','Staged account adoption: verify the pre-staged account and apply the restrictive policy','Pre-create a disabled, password-protected user in Emby and run the attach flow.');
 if(p==='plex')manual(checks,'plex.sharing','Invitation and sharing (not implemented: no documented API)','Nothing to certify until Plex documents an API; record the current state.');
}
async function seerr(env:Env,f:typeof fetch,checks:Check[]){
 const url=env.CERTIFY_SEERR_URL,key=env.CERTIFY_SEERR_KEY;
 if(!url||!key)skip(checks,'seerr.auth','API key is valid and administrative','Set CERTIFY_SEERR_URL and CERTIFY_SEERR_KEY (and SEERR_ALLOWED_ORIGINS).');
 else{
 const cfg={url,apiKey:key,allowedOrigins:(env.SEERR_ALLOWED_ORIGINS??'').split(',').map(s=>s.trim()).filter(Boolean)};
 await run(checks,'seerr.auth','API key is valid and administrative',async()=>{await verifySeerr(cfg,f);return 'authenticated';});
 const uid=env.CERTIFY_SEERR_JELLYFIN_ID,name=env.CERTIFY_SEERR_USERNAME,sid=Number(env.CERTIFY_SEERR_USER_ID);
 if(uid&&name)await run(checks,'seerr.link','Test Jellyfin user is found and identity-checked',async()=>{const o=await observeSeerr(cfg,uid,name,f);if(o.state!=='linked')throw Error('state_'+o.state);return 'linked';});
 else skip(checks,'seerr.link','Test Jellyfin user is found','Set CERTIFY_SEERR_JELLYFIN_ID and CERTIFY_SEERR_USERNAME (plixfen_<32 hex>).');
 if(Number.isSafeInteger(sid)&&sid>1)await run(checks,'seerr.quota','Request quota is readable',async()=>{const q=await readSeerrQuota(cfg,sid,f);return 'movie limit '+q.movie.limit+', tv limit '+q.tv.limit;});
 else skip(checks,'seerr.quota','Request quota is readable','Set CERTIFY_SEERR_USER_ID.');
 }
 manual(checks,'seerr.enforce','Suspend and restore: permission goes 0 then REQUEST, quotas applied, admin accounts untouched','Run enforcement for a test subscription; confirm in Seerr UI; confirm an admin user is reported protected.');
}
export async function certify(target:Target,env:Env,fetcher:typeof fetch=fetch):Promise<Report>{
 refuseLiveKeys(env);const checks:Check[]=[];const startedAt=new Date().toISOString();
 if(target==='stripe')await stripe(env,fetcher,checks);else if(target==='paypal')await paypal(env,fetcher,checks);else if(target==='seerr')await seerr(env,fetcher,checks);else await media(target,env,fetcher,checks);
 return {target,startedAt,checks,ok:!checks.some(c=>c.status==='fail')};
}
export function renderReport(r:Report){
 const icon:Record<Status,string>={pass:'PASS',fail:'FAIL',skip:'SKIP',manual:'MANUAL'};
 const done=r.checks.filter(c=>c.status==='pass').length,man=r.checks.filter(c=>c.status==='manual').length;
 return '# Certification evidence: '+r.target+'\n\nRun at '+r.startedAt+'. Automated: '+done+' passed, '+r.checks.filter(c=>c.status==='fail').length+' failed, '+r.checks.filter(c=>c.status==='skip').length+' skipped. Manual steps still required: '+man+'.\n\nThis report is evidence for a human sign-off. It does not certify the integration and does not enable anything.\n\n| Result | Check | Detail |\n|---|---|---|\n'+r.checks.map(c=>'| '+icon[c.status]+' | '+c.title.replace(/\|/g,'/')+' | '+c.detail.replace(/\|/g,'/')+' |').join('\n')+'\n';
}
