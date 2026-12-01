import test from 'node:test';
import assert from 'node:assert/strict';
import {validateBranding,contrastWithWhite} from '../packages/domain/branding.ts';
test('accepts valid branding and normalises case',()=>{
 assert.deepEqual(validateBranding({displayName:' Acme TV ',accent:'#0866E8',logoUrl:'https://cdn.example.test/logo.png'}),{displayName:'Acme TV',accent:'#0866e8',logoUrl:'https://cdn.example.test/logo.png'});
 assert.equal(validateBranding({displayName:'A',accent:'#0866e8'}).logoUrl,null);
});
test('rejects unsafe or unreadable branding',()=>{
 for(const bad of [{displayName:'',accent:'#0866e8'},{displayName:'<script>',accent:'#0866e8'},{displayName:'x'.repeat(61),accent:'#0866e8'},{displayName:'A',accent:'red'},{displayName:'A',accent:'#0866e8;}body{display:none'},{displayName:'A',accent:'#ffff00'},
  {displayName:'A',accent:'#0866e8',logoUrl:'http://example.test/a.png'},{displayName:'A',accent:'#0866e8',logoUrl:'javascript:alert(1)'},{displayName:'A',accent:'#0866e8',logoUrl:'https://user:pw@example.test/a.png'},{displayName:'A',accent:'#0866e8',logoUrl:'https://example.test/a.png"onerror="x'}])
  assert.throws(()=>validateBranding(bad),/invalid_branding/,JSON.stringify(bad));
});
test('contrast helper',()=>{assert.ok(contrastWithWhite('#000000')>20);assert.ok(contrastWithWhite('#ffffff')<1.1);});
