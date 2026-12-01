// Step-up re-authentication: actions that move money, change who can get in, or point the platform at something outside it ask for the password
// (and authenticator code, if enabled) again, even in a signed-in session. Confirmation lasts a few minutes so a run of related changes is not tedious.
export const STEP_UP_MINUTES=10;
const exact=new Set(['/payments/refund','/operations/override','/operations/migrate-approve','/operations/migrate-rollback','/operations/migrate-recover','/operations/emby-adopt','/domains/remove','/email/save','/email/remove','/seerr/configure','/resellers/suspension','/resellers/funding-offer','/refund-cases/resolve','/refund-cases/policy','/platform/finance/suspend','/platform/finance/void','/platform/finance/policy','/platform/finance/tax','/expenses/void','/impersonate/start','/grants/void','/customers/erase','/grants/add','/repairs/assign','/repairs/resolve','/developers/token/create','/developers/webhook/add','/developers/webhook/enable']);
export function needsStepUp(method:string,path:string,role:string){return method==='POST'&&role!=='customer'&&exact.has(path);}
export const stepUpPaths=()=>[...exact];
export const stepUpFresh=(steppedUpAt:Date|null|undefined,now=Date.now())=>Boolean(steppedUpAt)&&now-steppedUpAt!.getTime()<STEP_UP_MINUTES*60000&&steppedUpAt!.getTime()<=now+5000;
// Fields that belong to the confirmation itself and must never be carried onto the replayed form.
export const stepUpFields=new Set(['csrf','confirm_password','confirm_otp']);
