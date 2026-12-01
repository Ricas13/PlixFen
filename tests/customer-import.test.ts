import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCustomerCsv,summarise,MAX_ROWS} from '../packages/domain/customer-import.ts';
const now=new Date('2026-06-15T12:00:00Z');
test('reads a spreadsheet export with a header, in any column order and delimiter',()=>{
 const csv='Name,Email Address,Paid until\nAnn Lee,ANN@Example.com,2026-12-31\nBob,bob@example.com,\n';
 const p=parseCustomerCsv(csv,now);assert.equal(p.fatal,undefined);assert.deepEqual(p.rows.map(r=>[r.email,r.name,r.expires]),[['ann@example.com','Ann Lee','2026-12-31'],['bob@example.com','Bob',null]]);
 const tab=parseCustomerCsv('email\tname\texpires\nc@x.org\tCy\t2027-01-01',now);assert.equal(tab.rows[0]!.expires,'2027-01-01');
 const semi=parseCustomerCsv('email;expiry\nd@x.org;2027-02-02',now);assert.equal(semi.rows[0]!.name,'d','name defaults to the part before @');
 const noHeader=parseCustomerCsv('e@x.org,Eve,2026-07-01',now);assert.equal(noHeader.rows[0]!.email,'e@x.org');
 const quoted=parseCustomerCsv('email,name\nf@x.org,"Smith, Fred ""Fritz"""',now);assert.equal(quoted.rows[0]!.name,'Smith, Fred "Fritz"');
 assert.equal(parseCustomerCsv('﻿email\nbom@x.org',now).rows[0]!.email,'bom@x.org','byte-order mark from spreadsheet exports');
});
test('every row is checked and explained',()=>{
 const csv=['email,name,expires','bad,No at,2026-12-31','a@x.org,A,31/12/2026','b@x.org,B,2026-02-31','c@x.org,C,2020-01-01','d@x.org,D,','e@x.org,E,2099-01-01','a2@x.org,Dup,2026-12-31','a2@x.org,Dup2,2026-12-31','ok@x.org,<b>Eve</b>\u0000,2026-09-09'].join('\n');
 const p=parseCustomerCsv(csv,now);const by=(e:string)=>p.rows.find(r=>r.email===e)!;
 assert.match(p.rows[0]!.error!,/valid email/);assert.match(by('a@x.org').error!,/YYYY-MM-DD/);assert.match(by('b@x.org').error!,/real date/);assert.match(by('c@x.org').note!,/Already ended/);assert.match(by('d@x.org').note!,/No end date/);assert.match(by('e@x.org').error!,/too far/);
 assert.equal(p.rows.filter(r=>r.email==='a2@x.org').map(r=>!!r.error).join(),'false,true','the second copy is flagged');assert.equal(by('ok@x.org').name,'b Eve /b','markup and control characters removed');
 assert.deepEqual(summarise(p.rows),{total:9,errors:5,withAccess:2,withoutAccess:2});
 assert.equal(p.rows.find(r=>r.line===9)!.line,9,'line numbers match the pasted text');
});
test('files that are empty, huge or have no email column are refused as a whole',()=>{
 assert.equal(parseCustomerCsv('   \n  ',now).fatal,'empty');assert.equal(parseCustomerCsv('email\n',now).fatal,'empty');
 assert.equal(parseCustomerCsv('name,expires\nAnn,2026-12-31',now).fatal,'no_email_column');
 assert.equal(parseCustomerCsv('x'.repeat(100_001),now).fatal,'too_large');
 const many='email\n'+Array.from({length:MAX_ROWS+1},(_,i)=>'u'+i+'@x.org').join('\n');assert.equal(parseCustomerCsv(many,now).fatal,'too_many_rows');
 const ok='email\n'+Array.from({length:MAX_ROWS},(_,i)=>'u'+i+'@x.org').join('\n');assert.equal(parseCustomerCsv(ok,now).rows.length,MAX_ROWS);
});
test('hostile cells never become anything but plain text',()=>{
 const p=parseCustomerCsv('email,name\nx@y.org,=HYPERLINK("http://evil")\n"a@b.org","@SUM(1)"',now);for(const r of p.rows)assert.ok(!/[<>\u0000]/.test(r.name));assert.equal(p.rows.length,2);
});
