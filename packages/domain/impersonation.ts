// Who may act as whom. Deliberately narrow: only downwards, never sideways or upwards, never nested, never as a platform operator.
export type Role='admin'|'reseller'|'customer'|'support';
export type Actor={userId:string;role:Role;organisationId:string;sellerId:string;platformOperator:boolean;impersonating:boolean};
export type Target={userId:string;role:Role;organisationId:string;sellerId:string;sellerKind:'admin'|'reseller';isOperator:boolean;erased:boolean};
export const SESSION_MINUTES=60;
export function canImpersonate(a:Actor,t:Target):boolean{
 if(a.impersonating)return false;                       // no nesting: leave the current one first
 if(t.erased||t.isOperator||t.role==='support'||a.role==='support')return false;                // nobody acts as an erased account or as platform staff
 if(a.userId===t.userId)return false;                   // not as yourself
 if(a.platformOperator)return true;                     // the super admin: any admin, reseller or customer
 if(a.organisationId!==t.organisationId)return false;   // everyone else stays inside their own organisation
 if(a.role==='admin')return a.sellerId!==t.sellerId?(t.role==='reseller'&&t.sellerId!==a.sellerId&&t.sellerKind==='reseller'):t.role==='customer';
 if(a.role==='reseller')return t.role==='customer'&&t.sellerId===a.sellerId;
 return false;                                          // customers and support staff never impersonate
}
// Things an impersonator must never do, because they would outlast the session or move value or data out of the account:
//  - change how the account is secured, or speak for it (passwords, two-factor, deleting it, consent, joining)
//  - spend or move money (checkout, refunds, payment accounts, grants, repairs, promotions, wholesale funding)
//  - create a way back in (invitation / activation links, new resellers, webhooks, the sending mail server, custom domains, storefront links)
//  - take personal data out in bulk (exports, the data download)
// Plain support work (viewing, plans, streams, replying to the customer's own inbox) stays possible.
const blockedExact=new Set(['/account/delete','/terms/accept','/credentials/reveal','/switch','/impersonate/start','/step-up','/invite','/join','/trials/start','/customers/erase','/resellers']);
const blockedPrefix=['/security/','/checkout/','/recurring/','/changes/','/payments/','/funding/','/forgot-password','/reset-password','/notifications/','/email/','/domains/','/storefront/','/broadcasts/','/templates/','/help/','/reports/','/notices/','/referrals/','/support/','/developers/','/grants/','/repairs/','/import/','/promotions/','/resellers/','/refund-cases/','/platform/','/onboarding/'];
export const blockedWhileImpersonating=(method:string,path:string)=>method==='POST'&&(blockedExact.has(path)||blockedPrefix.some(p=>path.startsWith(p)));
// Downloads of personal data in bulk are refused as well (they are GET requests).
export const blockedGetWhileImpersonating=(path:string)=>path.startsWith('/exports/')||path==='/account/export.json';
export const roleLabel:Record<Role,string>={admin:'Administrator',reseller:'Reseller',customer:'Customer',support:'Support'};
