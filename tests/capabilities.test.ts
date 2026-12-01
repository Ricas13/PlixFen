import test from 'node:test';
import assert from 'node:assert/strict';
import {providerCapabilities,canAdvertiseHardStreamLimit} from '../packages/domain/capabilities.ts';
test('every supported provider declares capabilities with notes',()=>{
 assert.deepEqual(providerCapabilities.map(p=>p.provider).sort(),['emby','jellyfin','plex','silo']);
 for(const p of providerCapabilities){assert.ok(p.capabilities.length>0);for(const c of p.capabilities)assert.ok(c.note.length>20,p.provider+':'+c.key);}
});
test('hard stream limits are only advertised where enforced',()=>{
 assert.equal(canAdvertiseHardStreamLimit('silo'),true);assert.equal(canAdvertiseHardStreamLimit('jellyfin'),false);assert.equal(canAdvertiseHardStreamLimit('plex'),false);assert.equal(canAdvertiseHardStreamLimit('emby'),false);assert.equal(canAdvertiseHardStreamLimit('unknown'),false);
});
test('emby never claims automated account creation',()=>{
 const emby=providerCapabilities.find(p=>p.provider==='emby')!;assert.equal(emby.capabilities.find(c=>c.key==='account_create')!.level,'not_available');
});
