// Run last against a server instance: it deliberately locks this address out of login. The lock is stored in the database (shared by every node),
// so it outlives a restart: clear it afterwards with  DELETE FROM rate_limits;
import assert from 'node:assert/strict';
const base='http://127.0.0.1:3000';
const login=(password)=>fetch(base+'/login',{method:'POST',redirect:'manual',headers:{'Content-Type':'application/x-www-form-urlencoded',Origin:base},body:new URLSearchParams({email:'admin@example.test',password})});
let blocked=0,i=0;for(;i<12&&!blocked;i++){const r=await login('wrong-password-'+i);if(r.status===429)blocked=i;else assert.equal(r.status,401);}
assert.ok(blocked>0&&blocked<=10,'throttle must engage within 10 failures (engaged at '+blocked+')');
assert.equal((await login('test-password-very-long')).status,429,'valid credentials are refused while the address is throttled');
console.log('Login throttling counts failures and blocks brute force');
