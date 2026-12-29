import {readFileSync} from 'node:fs';
import test from 'node:test';import assert from 'node:assert/strict';
import {rows} from '../apps/web/translations.ts';import {translatePage,pickLang,phrase,isLang,LANGS,type Lang} from '../apps/web/i18n.ts';
const langs=(Object.keys(LANGS) as Lang[]).filter(l=>l!=='en');
test('every phrase has all four translations, with the same placeholders and no markup',()=>{
 const seen=new Set<string>();
 for(const row of rows){const en=row[0];assert.equal(row.length,5,en);assert.ok(!seen.has(en),'listed twice: '+en);seen.add(en);
  const slots=(s:string)=>[...new Set(s.match(/\{\d\}/g)??[])].sort().join();
  for(const t of row){assert.ok(t.trim()&&t===t.trim(),'empty or padded: '+en);assert.ok(!/[<>]/.test(t),'no markup: '+t);assert.equal(slots(t),slots(en),'placeholders differ: '+t);}}
});
test('the visitor’s choice wins, then their browser, then English',()=>{
 assert.equal(pickLang('fr','de'),'fr');assert.equal(pickLang('xx','pt-BR,pt;q=0.9,en;q=0.8'),'pt');assert.equal(pickLang(undefined,'nl,en;q=0.5,de;q=0.9'),'de');assert.equal(pickLang(undefined,'de;q=0,es;q=0.1'),'es');
 for(const a of [undefined,'','*','constructor','__proto__',';;;,,,q=','x'.repeat(9999)])assert.equal(pickLang(undefined,a),'en');assert.equal(isLang('constructor'),false);
});
test('names and messages are never rewritten, and values that a form sends stay as they are',()=>{
 const page='<!doctype html><html lang="en"><body><p translate="no">Help <b>Send</b></p><button>Send</button><input name="a" value="Send" placeholder="Your name"><select><option value="Send">Send</option></select><textarea aria-label="Your message">Send</textarea><script>"Send"</script></body></html>';
 assert.equal(translatePage(page,'en'),page);
 assert.equal(translatePage(page,'es'),'<!doctype html><html lang="es"><body><p translate="no">Help <b>Send</b></p><button>Enviar</button><input name="a" value="Send" placeholder="Tu nombre"><select><option value="Send">Enviar</option></select><textarea aria-label="Tu mensaje">Send</textarea><script>"Send"</script></body></html>');
});
test('text carried into a sentence stays escaped',()=>{
 for(const l of langs){const out=translatePage('<p>Welcome, &lt;img src=x onerror=1&gt; &amp; $&amp; &quot;.</p>',l);assert.ok(out.includes('&lt;img src=x onerror=1&gt; &amp; $&amp; &quot;')&&!out.includes('<img'),out);}
});
test('dates and day counts read naturally, and unknown text is reported and left in English',()=>{
 assert.equal(phrase('Your friend gets 7 days free.','es'),'Gratis para tu amigo: 7 días.');assert.equal(phrase('Until 05 Jan 2027','de'),'Bis 2027-01-05');
 assert.equal(translatePage('<p>Renews or ends on 2027-01-22 · 30 days left</p>','de'),'<p>Verlängert sich oder endet am 2027-01-22 · noch 30 Tage</p>');
 const miss:string[]=[];assert.equal(translatePage('<p>Never seen before</p><p>GBP 6.00</p><p>a@b.test</p>','fr',s=>miss.push(s)),'<p>Never seen before</p><p>GBP 6.00</p><p>a@b.test</p>');assert.deepEqual(miss,['Never seen before']);
});
test('odd or very long input is handled quickly',()=>{const t=Date.now();for(const s of ['<'.repeat(20000),'<a '+'"'.repeat(20001),'<p>'+'You get '.repeat(3000)+'</p>'])translatePage(s,'de');assert.ok(Date.now()-t<3000,'took '+(Date.now()-t)+' ms');});
// Pages that are hard to reach in a test (errors, email links): the fixed text is read from the source instead.
test('rarely seen customer pages are translated too',()=>{
 const src=readFileSync(new URL('../apps/web/admin.ts',import.meta.url),'utf8'),miss:string[]=[];let seen=0;
 const pages=['Activation unavailable','Too many attempts','Check your details','Please agree to continue','Confirm your email','Email confirmed','Choose a longer password','Link unavailable','Confirm your email first','Cannot join','Stop emails','Stopped','Link not valid','Reset password','Choose a new password','Check your email','Reset unavailable','Your account was deleted','Your temporary sign-in','Sign-in details not available','Password change unavailable','Set up authentication','Save your recovery codes','Security change unavailable','Not available','PayPal payment not confirmed','Cancellation not confirmed','Review plan change','Plan change unavailable','Checkout cannot be cancelled','Checkout unavailable','Complete PayPal payment','Thank you','Registration unavailable'];
 for(const title of pages){const hits=[...src.matchAll(new RegExp("layout\\('"+title+"','((?:[^'\\\\]|\\\\.)*)'",'g'))].map(m=>m[1]!.replace(/<[^>]*$/,'')).filter(x=>!x.includes('support accounts')&&!x.includes('acting as someone else'));assert.ok(hits.length,'page not found: '+title);
  for(const h of hits){seen++;translatePage('<h1>'+title+'</h1>'+h,'es',s=>miss.push(title+': '+s));}}
 assert.ok(seen>=pages.length);assert.deepEqual(miss,[]);
});
