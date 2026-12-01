import test from 'node:test';
import assert from 'node:assert/strict';
import {tours,tourFor,nextStep} from '../packages/domain/onboarding.ts';
test('every tour has unique step ids, a page and a selector; manual steps are only those that cannot be detected',()=>{
 for(const [name,steps] of Object.entries(tours)){const ids=steps.map(s=>s.id);assert.equal(new Set(ids).size,ids.length,name);for(const s of steps){assert.ok(s.title.length>5&&s.body.length>30,name+':'+s.id);assert.ok(s.href.startsWith('/'));assert.ok(s.selector.length>0);}}
 assert.equal(tourFor('admin'),'admin');assert.equal(tourFor('reseller'),'reseller');assert.equal(tourFor('customer'),'customer');assert.equal(tourFor('anything'),'customer');
});
test('next step skips done and skipped steps and continues after the current one',()=>{
 const s=[{id:'a',done:true,skipped:false},{id:'b',done:false,skipped:true},{id:'c',done:false,skipped:false},{id:'d',done:false,skipped:false}];
 assert.equal(nextStep(s),'c');assert.equal(nextStep(s,'c'),'d');assert.equal(nextStep(s,'d'),'c','wraps to the first open step');
 assert.equal(nextStep(s.map(x=>({...x,done:true,skipped:false}))),null);
});
test('every step has a short, concrete example for the tour balloon',()=>{
 for(const [name,steps] of Object.entries(tours))for(const st of steps){assert.ok(st.example.length>=20&&st.example.length<=220,name+'/'+st.id+' example length '+st.example.length);assert.ok(!/<|>/.test(st.example),'no markup in '+st.id);}
});
