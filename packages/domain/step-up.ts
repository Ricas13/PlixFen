// Step-up re-authentication: actions that move money, change who can get in, or point the platform at something outside it ask for the password
// (and authenticator code, if enabled) again, even in a signed-in session. Confirmation lasts a few minutes so a run of related changes is not tedious.
export const STEP_UP_MINUTES=10;
// Every state-changing (POST) route is classified here, one way or the other, and a test fails when a route exists that is in neither list, so a new route cannot be
// added without deciding whether it needs the password again. Customers are never asked (they cannot reach staff routes at all).
const exact=new Set([
 // money out or in, refunds and who gets paid
 '/payments/refund','/payments/connect','/payments/paypal','/payments/onboard','/payments/onboard-confirm','/refund-cases/resolve','/refund-cases/policy','/promotions/create',
 '/funding/purchase','/funding/resume','/funding/cancel-recurring','/resellers/funding-offer','/resellers/test-funding','/resellers/grant','/resellers','/resellers/suspension','/wholesale',
 // access given or taken outside normal payment
 '/operations/override','/operations/hold','/operations/migrate-approve','/operations/migrate-rollback','/operations/migrate-recover','/operations/emby-adopt','/grants/add','/grants/void',
 '/repairs/assign','/repairs/resolve','/import/confirm','/trials/configure','/disputes/settings','/seerr/policy','/seerr/disable','/customers/erase','/referrals/settings','/referrals/decide',
 // pointing the platform at something outside it, and standing credentials
 '/domains/add','/domains/remove','/email/save','/email/enable','/email/remove','/seerr/configure','/notifications/save','/servers/connect','/servers/attest',
 '/developers/token/create','/developers/webhook/add','/developers/webhook/enable','/broadcasts/send',
 // prices that customers will be charged
 '/plans/publish',
 // platform finance and tenants
 '/platform','/platform/rate','/platform/generate','/platform/publish','/platform/finance/tax','/platform/finance/verify','/platform/finance/issue','/platform/finance/paid','/platform/finance/void','/platform/finance/policy','/platform/finance/suspend',
 '/expenses/void','/impersonate/start']);
// Routes that deliberately do not ask, with the reason. Reasons are one of: own-account (a person acting on their own account, which has its own password check where it matters), customer (a customer
// action; customers cannot reach staff routes), reversible (only reduces access or exposure, or is trivially undone), cosmetic (wording and layout), bookkeeping, read-only (a preview or check that changes nothing).
export const stepUpExempt:Record<string,string>={
 '/logout':'own-account','/security/password':'own-account','/security/setup':'own-account','/security/confirm':'own-account','/security/disable':'own-account','/profile/name':'own-account','/switch':'own-account','/verify-email/resend':'own-account','/join':'own-account','/terms/accept':'own-account','/account/delete':'own-account','/inbox/read':'own-account','/inbox/email':'own-account','/inbox/settings':'own-account','/onboarding/skip':'own-account','/onboarding/done':'own-account','/onboarding/dismiss':'own-account','/onboarding/restart':'own-account','/impersonate/exit':'own-account','/language':'own-account',
 '/checkout/test':'customer','/checkout/extend':'customer','/checkout/change':'customer','/checkout/cancel':'customer','/checkout/resume':'customer','/checkout/paypal-capture':'customer','/recurring/payment-method':'customer','/recurring/restore':'customer','/recurring/cancel':'customer','/changes/schedule':'customer','/changes/cancel':'customer','/trials/start':'customer','/credentials/reveal':'customer','/help/report':'customer','/help/reply':'customer',
 '/email/disable':'reversible','/email/test':'reversible','/support/remove':'reversible','/broadcasts/cancel':'reversible','/developers/token/revoke':'reversible','/developers/webhook/remove':'reversible','/developers/webhook/test':'reversible','/notifications/disable':'reversible','/notifications/test':'reversible','/promotions/disable':'reversible','/plans/archive':'reversible','/domains/verify':'reversible','/streams/action':'reversible','/operations/retry':'reversible','/servers/refresh':'reversible','/storefront/registration':'reversible','/notices/add':'reversible','/notices/end':'reversible','/plans':'reversible',
 '/settings/currency':'cosmetic','/storefront/terms':'cosmetic','/storefront/branding':'cosmetic','/storefront/tax':'cosmetic','/templates/save':'cosmetic','/templates/delete':'cosmetic','/libraries':'cosmetic','/libraries/map':'cosmetic',
 '/servers':'bookkeeping', // a location label only: no address or credentials (connecting one is /servers/connect)
 '/expenses/add':'bookkeeping','/platform/alerts/ack':'bookkeeping','/reconciliation/ack':'bookkeeping','/customers':'bookkeeping','/reports/reply':'bookkeeping','/reports/close':'bookkeeping','/reports/reopen':'bookkeeping',
 '/import/preview':'read-only','/broadcasts/preview':'read-only','/payments/refund-check':'read-only','/operations/migrate':'read-only'};
// "/invite" asks only when it gives someone a staff login (a customer invitation does not).
export const INVITE_NEEDS_STEP_UP=new Set(['reseller','support','admin']);
export const stepUpConditional=['/invite'];
export function needsStepUp(method:string,path:string,role:string,kind?:string|null){return method==='POST'&&role!=='customer'&&(exact.has(path)||(path==='/invite'&&INVITE_NEEDS_STEP_UP.has(String(kind))));}
export const stepUpPaths=()=>[...exact];
export const stepUpFresh=(steppedUpAt:Date|null|undefined,now=Date.now())=>Boolean(steppedUpAt)&&now-steppedUpAt!.getTime()<STEP_UP_MINUTES*60000&&steppedUpAt!.getTime()<=now+5000;
// Fields that belong to the confirmation itself and must never be carried onto the replayed form.
export const stepUpFields=new Set(['csrf','confirm_password','confirm_otp']);
