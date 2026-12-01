// Runs independent checks one by one and reports each, so a failing area does not hide the others. Exits non-zero if any failed.
export function sections(){
 const results:{name:string;ok:boolean;why?:string}[]=[];
 return {
  async run(name:string,fn:()=>Promise<void>){try{await fn();results.push({name,ok:true});console.log('PASS  '+name);}catch(e:any){const why=String(e?.message??e).split('\n').slice(0,3).join(' | ').slice(0,300);results.push({name,ok:false,why});console.log('FAIL  '+name+'\n        '+why);}},
  finish(){const bad=results.filter(r=>!r.ok);console.log('\n'+(results.length-bad.length)+' passed, '+bad.length+' failed');if(bad.length)process.exitCode=1;}
 };
}
