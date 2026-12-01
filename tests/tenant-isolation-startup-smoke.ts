import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
// The server must refuse to start, with a clear reason, when REQUIRE_TENANT_RLS=true but tenant isolation would not really be in force.
const run=(env:Record<string,string|undefined>,ms=12000)=>new Promise<{code:number|null;out:string;healthy:boolean}>(resolve=>{
 const child=spawn('node',['--experimental-strip-types','apps/web/admin.ts'],{env:{...process.env,PORT:'0',HOST:'127.0.0.1',...env} as NodeJS.ProcessEnv,stdio:['ignore','pipe','pipe']});
 let out='';child.stdout.on('data',d=>out+=d);child.stderr.on('data',d=>out+=d);
 const timer=setTimeout(()=>{child.kill();resolve({code:null,out,healthy:true});},ms);
 child.on('exit',code=>{clearTimeout(timer);resolve({code,out,healthy:false});});
});
const base={REQUIRE_TENANT_RLS:'true'};
// 1. required, but no restricted role configured
let r=await run({...base,PG_TENANT_USER:'',PG_TENANT_PASSWORD:''});assert.notEqual(r.code,0);assert.ok(!r.healthy,'did not start');assert.match(r.out,/PG_TENANT_USER/);
// 2. a restricted-role setting that points at the all-powerful role (superuser or table owner) is refused
r=await run({...base,PG_TENANT_USER:process.env.PGUSER,PG_TENANT_PASSWORD:process.env.PGPASSWORD});
if(process.env.PG_TENANT_USER&&process.env.PGUSER===process.env.PG_TENANT_USER){console.log('  (case 2 skipped: this environment runs as the restricted role)');}
else{assert.notEqual(r.code,0);assert.ok(!r.healthy,'did not start with an over-privileged tenant role');assert.match(r.out,/Tenant isolation is not in force|bypass|owner|superuser/i);}
// 3. the real restricted role starts normally
if(process.env.PG_TENANT_USER&&process.env.PGUSER!==process.env.PG_TENANT_USER){r=await run({...base});assert.ok(r.healthy,'starts with the restricted role: '+r.out.slice(0,300));}
else console.log('  (case 3 skipped: no restricted role configured here)');
console.log('Tenant isolation startup checks passed');
