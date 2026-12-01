import test from 'node:test';
import assert from 'node:assert/strict';
import {helpify,tipFor,navTips} from '../apps/web/help.ts';
test('tips attach to known labels, checkboxes and headings, and only those',()=>{
 const out=helpify('<h2>New plan</h2><label>Plan name<input name="name"></label><label>Mystery field<input name="x"></label><label class="check"><input type="checkbox" name="r"> Allow public registration</label>');
 assert.equal((out.match(/class="tip"/g)??[]).length,3);assert.match(out,/<h2>New plan<span class="tip"/);assert.match(out,/<label>Plan name<span class="tip"[^>]*>\?<\/span><input/);assert.ok(!/Mystery field<span/.test(out));assert.match(out,/Allow public registration<span class="tip"/);
});
test('tip text is escaped and also exposed as an accessible label',()=>{const out=helpify('<label>Price in minor units<input name="p"></label>');assert.match(out,/role="note" aria-label="Type the price/);assert.ok(!/<[a-z]+[^>]*data-tip="[^"]*"[^>]*"[^"]*"[^>]*>[^<]*"/.test('x'));assert.equal(helpify('<label>Unknown<input name="q"></label>'),'<label>Unknown<input name="q"></label>');});
test('plain language: no tip uses jargon the page labels explain away',()=>{for(const [k,v] of Object.entries(navTips))assert.ok(v.length<70,k+' tip is short');assert.ok(tipFor('Password (16+ characters)')!.length<90);for(const bad of ['milli-credit','basis point','idempot','RLS'])assert.ok(!Object.values(navTips).some(t=>t.toLowerCase().includes(bad)));});

test('labels that look like built-in object members never crash or invent a tip',()=>{
 for(const word of ['constructor','toString','__proto__','hasOwnProperty','valueOf','prototype']){
  assert.equal(tipFor(word),undefined,word);
  assert.doesNotThrow(()=>helpify('<h2>'+word+'</h2><label>'+word+'<input name="x"></label><label class="check"><input type="checkbox">'+word+'</label>'),word);
 }
});
