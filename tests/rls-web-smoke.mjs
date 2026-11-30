import assert from 'node:assert/strict';
// Runs against a server whose authenticated requests use the RLS-restricted role.
const base='http://127.0.0.1:3000';
const request=(path,opts={})=>fetch(base+path,{redirect:'manual',...opts});
const post=(path,fields,cookie)=>request(path,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:base,Cookie:cookie},body:new URLSearchParams(fields)});
const login=await request('/login',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:base},body:new URLSearchParams({email:'admin@example.test',password:'test-password-very-long'})});
assert.equal(login.status,303);const cookie=login.headers.get('set-cookie').split(';')[0];
for(const p of ['/','/getting-started','/inbox','/audit','/growth','/exports','/email','/streams','/activity','/domains','/servers','/libraries','/plans','/customers','/resellers','/wholesale','/operations','/payments','/refund-cases','/reconciliation','/storefront','/security','/billing']){
 const r=await request(p,{headers:{Cookie:cookie}});assert.equal(r.status,200,p+' under RLS (status '+r.status+' '+(r.headers.get('location')??'')+')');
}
const csrf=(await (await request('/servers',{headers:{Cookie:cookie}})).text()).match(/name="csrf" value="([^"]+)"/)[1];
const location='RLS-'+Date.now();
assert.equal((await post('/servers',{csrf,provider:'jellyfin',location},cookie)).status,303);
assert.match(await (await request('/servers',{headers:{Cookie:cookie}})).text(),new RegExp(location));
console.log('Authenticated workflows pass with tenant row-level security enforced');
