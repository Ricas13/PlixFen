// Growth graphics: smooth gradient area lines, animated bars (negative-aware), sparklines and KPI cards. Server-rendered SVG; the
// optional hover crosshair/tooltip is progressive enhancement in ui.js. Every chart keeps a table view and an aria summary.
const esc=(x:unknown)=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export type P={label:string;value:number};
export type Series={name:string;cls:'s1'|'s2';points:P[]};
export const nice=(v:number)=>{if(!(v>0))return 1;const p=10**Math.floor(Math.log10(v)),f=v/p;return (f<=1?1:f<=2?2:f<=5?5:10)*p;};
const W=640,H=250,L=54,R=16,T=18,B=30;
// Horizontal-tangent smoothing never overshoots the data, so a line never dips below a true value or zero.
const smooth=(c:readonly (readonly [number,number])[])=>c.map((p,i)=>{if(!i)return 'M'+p[0].toFixed(1)+' '+p[1].toFixed(1);const q=c[i-1]!,mx=(q[0]+p[0])/2;return 'C'+mx.toFixed(1)+' '+q[1].toFixed(1)+' '+mx.toFixed(1)+' '+p[1].toFixed(1)+' '+p[0].toFixed(1)+' '+p[1].toFixed(1);}).join(' ');
const table=(title:string,series:Series[],fmt:(n:number)=>string)=>'<details class="viz-table"><summary>View as table</summary><table><thead><tr><th>Period</th>'+series.map(s=>'<th>'+esc(s.name)+'</th>').join('')+'</tr></thead><tbody>'+series[0]!.points.map((p,i)=>'<tr><td>'+esc(p.label)+'</td>'+series.map(s=>'<td>'+esc(fmt(s.points[i]!.value))+'</td>').join('')+'</tr>').join('')+'</tbody></table></details>';
const head=(id:string,title:string,sub?:string)=>'<figcaption><strong id="'+esc(id)+'-t">'+esc(title)+'</strong>'+(sub?'<span>'+esc(sub)+'</span>':'')+'</figcaption>';
const legend=(series:Series[])=>series.length>1?'<div class="gv-legend">'+series.map(s=>'<span class="gv-key gv-'+s.cls+'"><i></i>'+esc(s.name)+'</span>').join('')+'</div>':'';
export function areaChart(o:{id:string;title:string;subtitle?:string;series:Series[];format:(n:number)=>string;empty?:string}){
 const n=o.series[0]?.points.length??0;
 if(!n||o.series.every(s=>s.points.every(p=>p.value===0)))return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t">'+head(o.id,o.title,o.subtitle)+'<div class="viz-empty">'+esc(o.empty??'Nothing to show yet. This fills in as customers join.')+'</div></figure>';
 const max=nice(Math.max(...o.series.flatMap(s=>s.points.map(p=>p.value)))),iw=W-L-R,ih=H-T-B,step=n>1?iw/(n-1):iw;
 const x=(i:number)=>n>1?L+step*i:L+iw/2,y=(v:number)=>T+ih-(v/max)*ih;
 const grid=[0,max/2,max].map(t=>'<line class="viz-grid" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(t).toFixed(1)+'" y2="'+y(t).toFixed(1)+'"/><text class="viz-ytick" x="'+(L-8)+'" y="'+(y(t)+4).toFixed(1)+'" text-anchor="end">'+esc(o.format(t))+'</text>').join('');
 const last=n-1,xl=[0,Math.floor(n/2),last].filter((v,i,a)=>a.indexOf(v)===i).map(i=>'<text class="viz-xtick" x="'+x(i).toFixed(1)+'" y="'+(H-8)+'" text-anchor="'+(i===0?'start':i===last?'end':'middle')+'">'+esc(o.series[0]!.points[i]!.label)+'</text>').join('');
 const defs='<defs>'+o.series.map(s=>'<linearGradient id="'+esc(o.id)+'-'+s.cls+'" class="gv-grad gv-'+s.cls+'" x1="0" y1="0" x2="0" y2="1"><stop class="a" offset="0"/><stop class="b" offset="1"/></linearGradient>').join('')+'</defs>';
 const paths=o.series.map(s=>{const c=s.points.map((p,i)=>[x(i),y(p.value)] as const);const d=smooth(c);return '<path class="gv-area gv-'+s.cls+'" fill="url(#'+esc(o.id)+'-'+s.cls+')" d="'+d+' L'+c[last]![0].toFixed(1)+' '+(T+ih)+' L'+c[0]![0].toFixed(1)+' '+(T+ih)+'Z"/><path class="gv-line gv-'+s.cls+'" pathLength="1" d="'+d+'"/>';}).join('');
 const dots=o.series.map(s=>'<circle class="gv-dot gv-'+s.cls+'" r="4.5" cx="0" cy="0" hidden/>').join('');
 const labelEnd=o.series.map(s=>{const p=s.points[last]!;return '<text class="viz-label" x="'+(x(last)-4).toFixed(1)+'" y="'+(y(p.value)-9).toFixed(1)+'" text-anchor="end">'+esc(o.format(p.value))+'</text>';}).join('');
 const data={xs:o.series[0]!.points.map((_,i)=>+x(i).toFixed(1)),labels:o.series[0]!.points.map(p=>p.label),series:o.series.map(s=>({name:s.name,cls:s.cls,ys:s.points.map(p=>+y(p.value).toFixed(1)),text:s.points.map(p=>o.format(p.value))})),w:W,h:H,t:T,b:B};
 const summary=o.title+'. '+o.series.map(s=>s.name+' now '+o.format(s.points[last]!.value)).join(', ')+'.';
 return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t" data-gv="'+esc(JSON.stringify(data))+'">'+head(o.id,o.title,o.subtitle)+legend(o.series)+'<div class="gv-wrap"><svg class="viz-svg" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(summary)+'" preserveAspectRatio="xMidYMid meet">'+defs+grid+paths+'<line class="gv-cross" y1="'+T+'" y2="'+(T+ih)+'" hidden/>'+dots+labelEnd+xl+'</svg><div class="gv-tip" hidden></div></div>'+table(o.title,o.series,o.format)+'</figure>';
}
export function barChart(o:{id:string;title:string;subtitle?:string;points:P[];format:(n:number)=>string;empty?:string;unit:string}){
 const pts=o.points,n=pts.length;
 if(!n||pts.every(p=>p.value===0))return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t">'+head(o.id,o.title,o.subtitle)+'<div class="viz-empty">'+esc(o.empty??'Nothing to show yet.')+'</div></figure>';
 const hi=Math.max(0,...pts.map(p=>p.value)),lo=Math.min(0,...pts.map(p=>p.value));const top=nice(hi),bot=lo<0?-nice(-lo):0,span=top-bot;
 const iw=W-L-R,ih=H-T-B,step=iw/n,y=(v:number)=>T+ih-((v-bot)/span)*ih,x=(i:number)=>L+step*i+step/2,y0=y(0);
 const ticks=bot<0?(pts.some(p=>p.value>0)?[bot,0,top]:[bot,0]):[0,top/2,top]; // nothing above zero: no second label on the zero line
 const grid=ticks.map(t=>'<line class="viz-grid'+(t===0?' gv-zero':'')+'" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(t).toFixed(1)+'" y2="'+y(t).toFixed(1)+'"/><text class="viz-ytick" x="'+(L-8)+'" y="'+(y(t)+4).toFixed(1)+'" text-anchor="end">'+esc(o.format(t))+'</text>').join('');
 const bw=Math.max(3,Math.min(26,step*0.62)),r=Math.min(5,bw/2);
 const bars=pts.map((p,i)=>{if(p.value===0)return '';const yy=y(p.value),pos=p.value>0,h=Math.abs(yy-y0),bx=x(i)-bw/2,rr=Math.min(r,h);
  const d=pos?'M'+bx.toFixed(1)+' '+y0.toFixed(1)+'V'+(yy+rr).toFixed(1)+'a'+rr+' '+rr+' 0 0 1 '+rr+' -'+rr+'h'+(bw-2*rr).toFixed(1)+'a'+rr+' '+rr+' 0 0 1 '+rr+' '+rr+'V'+y0.toFixed(1)+'Z':'M'+bx.toFixed(1)+' '+y0.toFixed(1)+'V'+(yy-rr).toFixed(1)+'a'+rr+' '+rr+' 0 0 0 '+rr+' '+rr+'h'+(bw-2*rr).toFixed(1)+'a'+rr+' '+rr+' 0 0 0 '+rr+' -'+rr+'V'+y0.toFixed(1)+'Z';
  return '<path class="gv-bar '+(pos?'gv-s1':'gv-neg')+'" d="'+d+'"><title>'+esc(p.label+': '+o.format(p.value))+'</title></path>';}).join('');
 const last=n-1,xl=[0,Math.floor(n/2),last].filter((v,i,a)=>a.indexOf(v)===i).map(i=>'<text class="viz-xtick" x="'+x(i).toFixed(1)+'" y="'+(H-8)+'" text-anchor="'+(i===0?'start':i===last?'end':'middle')+'">'+esc(pts[i]!.label)+'</text>').join('');
 const maxI=pts.reduce((m,p,i)=>p.value>pts[m]!.value?i:m,0);const peak=pts[maxI]!.value>0?'<text class="viz-label" x="'+x(maxI).toFixed(1)+'" y="'+(y(pts[maxI]!.value)-8).toFixed(1)+'" text-anchor="middle">'+esc(o.format(pts[maxI]!.value))+'</text>':'';
 return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t">'+head(o.id,o.title,o.subtitle)+'<div class="gv-wrap"><svg class="viz-svg" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(o.title+'. Total '+o.format(pts.reduce((a,p)=>a+p.value,0))+'. Best '+pts[maxI]!.label+' '+o.format(pts[maxI]!.value)+'.')+'" preserveAspectRatio="xMidYMid meet">'+grid+bars+peak+xl+'</svg></div>'+table(o.title,[{name:o.unit,cls:'s1',points:pts}],o.format)+'</figure>';
}
export function sparkline(points:number[]){
 if(points.length<2||points.every(v=>v===0))return '<svg class="gv-spark" viewBox="0 0 120 36" aria-hidden="true"><line class="viz-grid" x1="0" x2="120" y1="30" y2="30"/></svg>';
 const hi=Math.max(...points),lo=Math.min(...points),span=hi-lo||1,c=points.map((v,i)=>[2+i*(116/(points.length-1)),32-((v-lo)/span)*26] as const);const d=smooth(c);
 return '<svg class="gv-spark" viewBox="0 0 120 36" aria-hidden="true"><defs><linearGradient id="sp" class="gv-grad gv-s1" x1="0" y1="0" x2="0" y2="1"><stop class="a" offset="0"/><stop class="b" offset="1"/></linearGradient></defs><path class="gv-area gv-s1" fill="url(#sp)" d="'+d+' L'+c.at(-1)![0].toFixed(1)+' 36 L2 36Z"/><path class="gv-line gv-s1" pathLength="1" d="'+d+'"/></svg>';
}
export function kpi(o:{label:string;value:string;sub:string;spark:number[];tip:string;good?:boolean|null}){
 return '<article class="card kpi"><div class="label" data-tip="'+esc(o.tip)+'">'+esc(o.label)+'</div><div class="stat">'+esc(o.value)+'</div>'+sparkline(o.spark)+'<div class="kpi-sub'+(o.good===true?' up':o.good===false?' down':'')+'">'+esc(o.sub)+'</div></article>';
}
export const signed=(n:number,fmt:(n:number)=>string)=>(n>0?'+':n<0?'−':'')+fmt(Math.abs(n));
