import test from 'node:test';
import assert from 'node:assert/strict';
import {canImpersonate,blockedWhileImpersonating,blockedGetWhileImpersonating,type Actor,type Target} from '../packages/domain/impersonation.ts';
const O1='org-1',O2='org-2';
const actor=(role:Actor['role'],over:Partial<Actor>={}):Actor=>({userId:'actor',role,organisationId:O1,sellerId:role==='admin'?'s-admin':role==='reseller'?'s-res':'s-admin',platformOperator:false,impersonating:false,...over});
const target=(role:Target['role'],over:Partial<Target>={}):Target=>({userId:'target',role,organisationId:O1,sellerId:role==='reseller'?'s-res':'s-admin',sellerKind:role==='reseller'?'reseller':'admin',isOperator:false,erased:false,...over});
test('the platform operator may act as any admin, reseller or customer, in any organisation',()=>{
 const op=actor('admin',{platformOperator:true,organisationId:'platform'});
 for(const role of ['admin','reseller','customer'] as const)assert.equal(canImpersonate(op,target(role,{organisationId:O2})),true,role);
});
test('an administrator may act as their own resellers and customers only',()=>{
 const a=actor('admin');
 assert.equal(canImpersonate(a,target('reseller')),true);assert.equal(canImpersonate(a,target('customer')),true,'own customer');
 assert.equal(canImpersonate(a,target('customer',{sellerId:'s-res',sellerKind:'reseller'})),false,"a reseller's customers stay private to the reseller");
 assert.equal(canImpersonate(a,target('admin',{userId:'other-admin'})),false,'not another administrator');
 assert.equal(canImpersonate(a,target('reseller',{organisationId:O2,sellerId:'s-x'})),false,'not another organisation');
 assert.equal(canImpersonate(a,target('customer',{organisationId:O2})),false);
});
test('a reseller may act as their own customers only',()=>{
 const r=actor('reseller');
 assert.equal(canImpersonate(r,target('customer',{sellerId:'s-res',sellerKind:'reseller'})),true);
 assert.equal(canImpersonate(r,target('customer')),false,"not the administrator's customers");
 assert.equal(canImpersonate(r,target('admin')),false,'never upwards');assert.equal(canImpersonate(r,target('reseller',{userId:'peer',sellerId:'s-res2'})),false,'never sideways');
 assert.equal(canImpersonate(r,target('customer',{sellerId:'s-res',sellerKind:'reseller',organisationId:O2})),false);
});
test('customers never impersonate; nobody acts as themselves, an erased account or an operator; no nesting',()=>{
 assert.equal(canImpersonate(actor('customer'),target('customer')),false);
 const a=actor('admin'),op=actor('admin',{platformOperator:true});
 assert.equal(canImpersonate(a,target('customer',{userId:'actor'})),false,'self');
 for(const who of [a,op]){assert.equal(canImpersonate(who,target('customer',{erased:true})),false,'erased');assert.equal(canImpersonate(who,target('admin',{isOperator:true})),false,'platform staff');}
 assert.equal(canImpersonate({...op,impersonating:true},target('customer')),false,'already impersonating');assert.equal(canImpersonate({...a,impersonating:true},target('customer')),false);
});
test('sensitive account actions are blocked while impersonating, ordinary ones are not',()=>{
 for(const p of ['/security/password','/security/setup','/security/disable','/account/delete','/terms/accept','/checkout/test','/recurring/cancel','/changes/schedule','/credentials/reveal','/payments/connect','/payments/paypal','/payments/refund','/funding/purchase','/switch','/impersonate/start','/invite','/join','/trials/start','/customers/erase','/resellers','/resellers/grant','/notifications/save','/notifications/test','/email/save','/email/enable','/domains/add','/storefront/terms','/storefront/branding','/grants/add','/repairs/assign','/import/confirm','/promotions/create','/refund-cases/resolve','/onboarding/skip','/broadcasts/send','/templates/save','/support/remove','/developers/token/create','/developers/webhook/add'])assert.equal(blockedWhileImpersonating('POST',p),true,p);
 for(const p of ['/plans','/plans/publish','/customers','/inbox/read','/profile/name','/logout','/streams/action','/servers/refresh','/settings/currency'])assert.equal(blockedWhileImpersonating('POST',p),false,p);
 assert.equal(blockedWhileImpersonating('GET','/security/password'),false,'viewing is fine');
});
test('bulk personal-data downloads are refused while impersonating',()=>{
 for(const p of ['/exports/customers','/exports/transactions','/account/export.json'])assert.equal(blockedGetWhileImpersonating(p),true,p);
 for(const p of ['/exports','/customers','/audit','/payments'])assert.equal(blockedGetWhileImpersonating(p),false,p);
});
