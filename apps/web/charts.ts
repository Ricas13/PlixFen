// Server-rendered, dependency-free SVG charts. Conventions follow the dataviz guidance: zero baseline, thin marks with rounded
// data-ends, recessive grid, one y-axis, selective labels (min/max/last, never every point), native hover tooltips, and an
// always-available table view so nothing depends on colour or pointer alone. Colours come from CSS tokens (light/dark validated).
const esc=(x:unknown)=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export type Point={label:string;value:number;detail?:string};
export type ChartOptions={id:string;title:string;subtitle?:string;points:Point[];format:(n:number)=>string;kind:'bar'|'line';ariaUnit:string;emptyText?:string};
export function niceMax(v:number){if(!(v>0))return 1;const p=10**Math.floor(Math.log10(v)),f=v/p;return (f<=1?1:f<=2?2:f<=5?5:10)*p;}
const W=640,H=220,L=52,R=14,T=16,B=28;
function table(o:ChartOptions){return '<details class="viz-table"><summary>View as table</summary><table><thead><tr><th>Period</th><th>'+esc(o.ariaUnit)+'</th></tr></thead><tbody>'+o.points.map(p=>'<tr><td>'+esc(p.label)+'</td><td>'+esc(o.format(p.value))+'</td></tr>').join('')+'</tbody></table></details>';}
export function chart(o:ChartOptions){
 const head='<figure class="viz" aria-labelledby="'+esc(o.id)+'-t"><figcaption><strong id="'+esc(o.id)+'-t">'+esc(o.title)+'</strong>'+(o.subtitle?'<span>'+esc(o.subtitle)+'</span>':'')+'</figcaption>';
 const pts=o.points;if(!pts.length||pts.every(p=>p.value===0))return head+'<div class="viz-empty">'+esc(o.emptyText??'No data yet. This chart fills in as activity happens.')+'</div></figure>';
 const max=niceMax(Math.max(...pts.map(p=>p.value))),iw=W-L-R,ih=H-T-B,n=pts.length,step=iw/n;
 const y=(v:number)=>T+ih-(v/max)*ih,x=(i:number)=>L+step*i+step/2;
 const ticks=[0,max/2,max];
 let grid=ticks.map(t=>'<line class="viz-grid" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(t).toFixed(1)+'" y2="'+y(t).toFixed(1)+'"/><text class="viz-ytick" x="'+(L-8)+'" y="'+(y(t)+4).toFixed(1)+'" text-anchor="end">'+esc(o.format(t))+'</text>').join('');
 const maxI=pts.reduce((m,p,i)=>p.value>pts[m]!.value?i:m,0),last=n-1;
 const xl=[0,Math.floor(n/2),last].filter((v,i,a)=>a.indexOf(v)===i).map(i=>'<text class="viz-xtick" x="'+x(i).toFixed(1)+'" y="'+(H-8)+'" text-anchor="'+(i===0?'start':i===last?'end':'middle')+'">'+esc(pts[i]!.label)+'</text>').join('');
 let marks='';
 if(o.kind==='bar'){
  const bw=Math.max(2,Math.min(22,step*0.62)),r=Math.min(4,bw/2);
  marks=pts.map((p,i)=>{const h=Math.max(0,(p.value/max)*ih),bx=x(i)-bw/2,by=T+ih-h;
   const bar=h<=0?'':'<path class="viz-bar" d="M'+bx.toFixed(1)+' '+(T+ih)+'V'+(by+r).toFixed(1)+'a'+r+' '+r+' 0 0 1 '+r+' -'+r+'h'+(bw-2*r).toFixed(1)+'a'+r+' '+r+' 0 0 1 '+r+' '+r+'V'+(T+ih)+'Z"/>';
   return '<g class="viz-hit"><rect class="viz-hitbox" x="'+(x(i)-step/2).toFixed(1)+'" y="'+T+'" width="'+step.toFixed(1)+'" height="'+ih+'"/>'+bar+'<title>'+esc(p.label+': '+o.format(p.value)+(p.detail?' · '+p.detail:''))+'</title></g>';}).join('');
 }else{
  const coords=pts.map((p,i)=>[x(i),y(p.value)] as const);
  const line=coords.map((c,i)=>(i?'L':'M')+c[0].toFixed(1)+' '+c[1].toFixed(1)).join(' ');
  marks='<path class="viz-area" d="'+line+' L'+coords[last]![0].toFixed(1)+' '+(T+ih)+' L'+coords[0]![0].toFixed(1)+' '+(T+ih)+'Z"/><path class="viz-line" d="'+line+'"/>'
   +pts.map((p,i)=>'<g class="viz-hit"><rect class="viz-hitbox" x="'+(x(i)-step/2).toFixed(1)+'" y="'+T+'" width="'+step.toFixed(1)+'" height="'+ih+'"/><circle class="viz-dot" cx="'+coords[i]![0].toFixed(1)+'" cy="'+coords[i]![1].toFixed(1)+'" r="'+(i===last?4:0)+'"/><title>'+esc(p.label+': '+o.format(p.value))+'</title></g>').join('');
 }
 // Selective direct labels: the peak and the latest value only.
 const lab=(i:number,anchor:string)=>'<text class="viz-label" x="'+x(i).toFixed(1)+'" y="'+(y(pts[i]!.value)-8).toFixed(1)+'" text-anchor="'+anchor+'">'+esc(o.format(pts[i]!.value))+'</text>';
 const labels=pts[maxI]!.value>0?lab(maxI,maxI===0?'start':maxI===last?'end':'middle'):'';
 const lastLabel=last!==maxI&&pts[last]!.value>0&&pts[last]!.value!==pts[maxI]!.value?lab(last,'end'):'';
 return head+'<svg class="viz-svg" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(o.title+'. Peak '+o.format(pts[maxI]!.value)+' on '+pts[maxI]!.label+'. Latest '+o.format(pts[last]!.value)+'.')+'" preserveAspectRatio="xMidYMid meet">'+grid+marks+labels+lastLabel+xl+'</svg>'+table(o)+'</figure>';
}
export const moneyFmt=(currency:string)=>(minor:number)=>{try{return new Intl.NumberFormat('en-GB',{style:'currency',currency,maximumFractionDigits:minor%100===0&&Math.abs(minor)>=10000?0:2}).format(minor/100);}catch{return currency+' '+(minor/100).toFixed(2);}};
export const intFmt=(n:number)=>String(Math.round(n));
