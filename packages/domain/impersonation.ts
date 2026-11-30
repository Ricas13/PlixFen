// Who may act as whom. Deliberately narrow: only downwards, never sideways or upwards, never nested, never as a platform operator.
export type Role='admin'|'reseller'|'customer';
export type Actor={userId:string;role:Role;organisationId:string;sellerId:string;platformOperator:boolean;impersonating:boolean};
export type Target={userId:string;role:Role;organisationId:string;sellerId:string;sellerKind:'admin'|'reseller';isOperator:boolean;erased:boolean};
export const SESSION_MINUTES=60;
export function canImpersonate(a:Actor,t:Target):boolean{
 if(a.impersonating)return false;                       // no nesting: leave the current one first
 if(t.erased||t.isOperator)return false;                // nobody acts as an erased account or as platform staff
 if(a.userId===t.userId)return false;                   // not as yourself
 if(a.platformOperator)return true;                     // the super admin: any admin, reseller or customer
 if(a.organisationId!==t.organisationId)return false;   // everyone else stays inside their own organisation
 if(a.role==='admin')return a.sellerId!==t.sellerId?(t.role==='reseller'&&t.sellerId!==a.sellerId&&t.sellerKind==='reseller'):t.role==='customer';
 if(a.role==='reseller')return t.role==='customer'&&t.sellerId===a.sellerId;
 return false;                                          // customers never impersonate
}
// Routes that must stay with the real account holder, so an impersonator cannot change how the account is secured, spend its money, read its credentials or consent for it.
const blockedExact=new Set(['/account/delete','/terms/accept','/credentials/reveal','/switch','/impersonate/start','/step-up']);
const blockedPrefix=['/security/','/checkout/','/recurring/','/changes/','/payments/connect','/payments/onboard','/payments/paypal','/funding/','/forgot-password','/reset-password'];
export const blockedWhileImpersonating=(method:string,path:string)=>method==='POST'&&(blockedExact.has(path)||blockedPrefix.some(p=>path.startsWith(p)));
export const roleLabel:Record<Role,string>={admin:'Administrator',reseller:'Reseller',customer:'Customer'};
