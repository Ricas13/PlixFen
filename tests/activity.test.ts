import test from 'node:test';
import assert from 'node:assert/strict';
import {normaliseRoute,ignoredRoute} from '../packages/db/activity.ts';
test('routes are normalised so identifiers and tokens never reach the log',()=>{
 assert.equal(normaliseRoute('/shop/4f1c2a3b-1111-2222-3333-444455556666/register'),'/shop/:id/register');
 assert.equal(normaliseRoute('/customers/42/edit?token=secret'),'/customers/:n/edit');
 assert.equal(normaliseRoute('/activate/'+'a'.repeat(48)),'/activate/:token');
 assert.equal(normaliseRoute('/plans'),'/plans');assert.equal(normaliseRoute('/'+'ab/'.repeat(200)).length,160);
});
test('assets, probes and badge polling are not logged',()=>{for(const p of ['/styles.css','/ui.js','/theme.js','/health','/ready','/metrics','/inbox/count'])assert.equal(ignoredRoute(p),true);for(const p of ['/plans','/streams','/inbox'])assert.equal(ignoredRoute(p),false);});
