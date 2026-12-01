// Honest, explicit capability matrix. "implemented" describes what this codebase does (mock/contract
// tested); NOTHING here is live-certified. A plan may only advertise what the provider can enforce.
export type Level='enforced'|'best_effort'|'manual'|'not_available'|'not_implemented';
export type Capability={key:string;label:string;level:Level;note:string};
export type ProviderCapabilities={provider:'jellyfin'|'plex'|'emby'|'silo';name:string;capabilities:Capability[]};
const c=(key:string,label:string,level:Level,note:string):Capability=>({key,label,level,note});
export const providerCapabilities:ProviderCapabilities[]=[
 {provider:'jellyfin',name:'Jellyfin',capabilities:[
  c('account_create','Account creation','enforced','Restricted account created with a restrictive library policy and one-time temporary credentials (sandbox-enabled).'),
  c('libraries','Library-level permissions','enforced','Per-user library policy with readback and drift correction.'),
  c('suspend','Suspension and restoration','enforced','Account disabled/enabled with readback.'),
  c('stream_limit','Concurrent stream limit','best_effort','Jellyfin has no hard provider-side admission limit. A playback-session watchdog stops excess sessions after they start; this is client-dependent and is not advertised as a hard limit.'),
  c('migration','Same-provider migration','best_effort','Sandbox adapter with source/destination stream-stop readback; not live-certified.'),
 ]},
 {provider:'silo',name:'Silo Server',capabilities:[
  c('account_create','Account creation','enforced','Restricted account with guarded, revision-checked policy writes (sandbox-enabled).'),
  c('libraries','Library permissions','enforced','Native library policy with readback.'),
  c('stream_limit','Concurrent stream limit','enforced','Native policy limit with guarded updates; requires a verified capability attestation before a plan can be published.'),
  c('suspend','Suspension and restoration','enforced','Native disable/enable with readback.'),
  c('migration','Same-provider migration','enforced','Staged, journalled cutover with verified source suspension and pre-cutover rollback (sandbox).'),
 ]},
 {provider:'emby',name:'Emby',capabilities:[
  c('account_create','Automated account creation','not_available','Emby documents POST /Users/New (create by name) but states no atomic way to create the account disabled and password-protected, so PlixFen will not create it: a window with an enabled, passwordless account is unacceptable. Only attaching a pre-staged, disabled, password-protected account is supported.'),
  c('attach_staged','Attach pre-staged account','manual','An administrator stages a disabled, password-protected user in Emby; PlixFen verifies it and applies the restrictive policy.'),
  c('libraries','Library permissions','best_effort','Policy write with readback on attached accounts.'),
  c('stream_limit','Concurrent stream limit','not_implemented','Not advertised for Emby.'),
 ]},
 {provider:'plex',name:'Plex',capabilities:[
  c('discovery','Server and library discovery','best_effort','Read-only discovery (mock-tested).'),
  c('invite','Account invitation and library sharing','not_implemented','Plex requires the customer to accept an invitation, but Plex\'s official developer documentation (PMS API) documents no invitation or library-sharing endpoints. Undocumented plex.tv endpoints are deliberately not used, so no invitation workflow or sharing adapter exists.'),
  c('stream_limit','Per-user stream or quality limits','not_available','Plex offers server-wide settings only; per-customer stream or quality restrictions are not claimed.'),
  c('suspend','Suspension and access management','not_implemented','No Plex share removal or suspension adapter exists yet, so Plex access cannot be suspended or reconciled by PlixFen.'),
 ]},
];
export const levelLabel:Record<Level,string>={enforced:'Enforced',best_effort:'Best effort',manual:'Manual step',not_available:'Not available',not_implemented:'Not implemented'};
// Plans may only promise a hard concurrent-stream limit where the provider enforces it.
export function canAdvertiseHardStreamLimit(provider:string){return providerCapabilities.find(p=>p.provider===provider)?.capabilities.find(x=>x.key==='stream_limit')?.level==='enforced';}
