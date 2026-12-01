import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync,readFileSync} from 'node:fs';
// Rolling upgrades and code rollback rely on migrations being additive for one release (docs/HIGH_AVAILABILITY.md, docs/RUNBOOKS.md).
// Migrations after the baseline below may not drop or rename anything, or rewrite column types, unless the file says why on a line like
//   -- destructive-approved: <reason and the release in which the old code was retired>
const BASELINE=58;
const forbidden=[/\bDROP\s+TABLE\b/i,/\bDROP\s+COLUMN\b/i,/\bRENAME\s+(TO|COLUMN)\b/i,/\bALTER\s+COLUMN\s+\w+\s+(SET\s+DATA\s+)?TYPE\b/i,/\bTRUNCATE\b/i,/\bDROP\s+SCHEMA\b/i,/\bDELETE\s+FROM\b(?![^;]*WHERE)/i];
test('migrations after the baseline are additive unless explicitly approved',()=>{
 const dir=new URL('../packages/db/migrations/',import.meta.url);const files=readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort();
 assert.ok(files.length>=58);const problems:string[]=[];
 for(const f of files){const n=Number(f.slice(0,3));if(n<=BASELINE)continue;const text=readFileSync(new URL(f,dir),'utf8');if(/^--\s*destructive-approved:\s*\S+/m.test(text))continue;
  const code=text.replace(/--.*$/gm,'');for(const re of forbidden)if(re.test(code))problems.push(f+' contains '+re);}
 assert.deepEqual(problems,[],'add "-- destructive-approved: <reason>" only after the previous release no longer needs the old schema');
});
test('every migration file is registered exactly once, in order',()=>{
 const dir=new URL('../packages/db/migrations/',import.meta.url);const files=readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)&&!f.startsWith('001')).sort();
 const src=readFileSync(new URL('../packages/db/connection.ts',import.meta.url),'utf8');const reg=[...src.matchAll(/\['(\d{3})','(\d{3}_[a-z0-9_]+\.sql)'\]/g)].map(m=>m[2]);
 assert.deepEqual(reg,files,'migration list in connection.ts matches the files on disk');
});
