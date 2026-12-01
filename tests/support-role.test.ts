import test from 'node:test';import assert from 'node:assert/strict';import {supportMayGet,supportMayPost,SUPPORT_NAV} from '../packages/domain/support-role.ts';import {canImpersonate,type Actor,type Target} from '../packages/domain/impersonation.ts';
test('support staff are default-deny',()=>{
 for(const p of ['/','/customers','/customers/why','/payments','/attention','/search','/security'])assert.equal(supportMayGet(p),true,p);
 for(const p of ['/plans','/exports/customers','/impersonate','/platform','/storefront','/servers','/anything','/customers/','//customers','/Customers','/customers/why/','/payments/refund'])assert.equal(supportMayGet(p),false,p);
 for(const p of ['/logout','/search','/security/password','/onboarding/skip'])assert.equal(supportMayPost(p),true,p);
 for(const p of ['/invite','/grants/add','/payments/refund','/import/confirm','/customers/erase','/storefront/tax','/support/remove','/impersonate/start','/anything','/securityx','/logout/x','/security'])assert.equal(supportMayPost(p),false,p);
 for(const h of SUPPORT_NAV)assert.equal(supportMayGet(h),true,'every menu entry is openable: '+h);
});
test('support staff never impersonate and are never impersonated',()=>{
 const a={userId:'a',role:'support',organisationId:'o',sellerId:'s',platformOperator:false,impersonating:false} as Actor,t={userId:'t',role:'customer',organisationId:'o',sellerId:'s',sellerKind:'admin',isOperator:false,erased:false} as Target;
 assert.equal(canImpersonate(a,t),false);assert.equal(canImpersonate({...a,role:'admin'},t),true);
 assert.equal(canImpersonate({...a,role:'admin',platformOperator:true},{...t,role:'support'}),false);
});
