// Usage: npm run certify -- <stripe|paypal|jellyfin|emby|plex|silo|seerr|all>
// Reads CERTIFY_* variables (see docs/CERTIFICATION.md). Writes certification-reports/<target>-<time>.md. Exit 1 on any failed check.
import {mkdirSync,writeFileSync} from 'node:fs';
import {certify,renderReport,targets,type Target} from '../../packages/domain/certification.ts';
const arg=process.argv[2];const list:Target[]=arg==='all'?[...targets]:targets.includes(arg as Target)?[arg as Target]:[];
if(!list.length){console.error('Usage: npm run certify -- <'+targets.join('|')+'|all>');process.exit(2);}
mkdirSync('certification-reports',{recursive:true});let failed=false;
for(const t of list){try{const r=await certify(t,process.env);const text=renderReport(r);writeFileSync('certification-reports/'+t+'-'+r.startedAt.replace(/[:.]/g,'-')+'.md',text);console.log(text);if(!r.ok)failed=true;}catch(e){console.error(t+': '+(e instanceof Error?e.message:'error'));failed=true;}}
process.exit(failed?1:0);
