// "Needs attention": the few things that need a person, most urgent first. Each item says what is wrong, how many, and where to fix it.
export type Severity='critical'|'warning'|'info';
export type Item={key:string;severity:Severity;title:string;detail:string;href:string;count:number};
const order:Record<Severity,number>={critical:0,warning:1,info:2};
export const rankItems=(items:Item[])=>items.filter(i=>i.count>0).sort((a,b)=>order[a.severity]-order[b.severity]||b.count-a.count||a.key.localeCompare(b.key));
export const plural=(n:number,one:string,many=one+'s')=>n+' '+(n===1?one:many);
export const worst=(items:Item[]):Severity|null=>items.length?items.reduce((w,i)=>order[i.severity]<order[w]?i.severity:w,items[0]!.severity):null;
