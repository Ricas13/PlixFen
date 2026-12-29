// Growth graphics: smooth gradient area lines, animated bars (negative-aware), sparklines and KPI cards. Server-rendered SVG; the
// optional hover crosshair/tooltip is progressive enhancement in ui.js. Every chart keeps a table view and an aria summary.
const esc=(x:unknown)=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export type P={label:string;value:number};
export type Series={name:string;cls:'s1'|'s2';points:P[]};
export const nice=(v:number)=>{if(!(v>0))return 1;const p=10**Math.floor(Math.log10(v)),f=v/p;return (f<=1?1:f<=2?2:f<=5?5:10)*p;};
// Drops a middle tick that would print the same label as a neighbour (half of 1 customer rounds to 1).
const distinct=(t:number[],f:(n:number)=>string)=>t.filter((v,i)=>i===0||i===t.length-1||(f(v)!==f(t[i-1]!)&&f(v)!==f(t[i+1]!)));
const W=640,H=250,L=54,R=16,T=18,B=30;
// Horizontal-tangent smoothing never overshoots the data, so a line never dips below a true value or zero.
const smooth=(c:readonly (readonly [number,number])[])=>c.map((p,i)=>{if(!i)return 'M'+p[0].toFixed(1)+' '+p[1].toFixed(1);const q=c[i-1]!,mx=(q[0]+p[0])/2;return 'C'+mx.toFixed(1)+' '+q[1].toFixed(1)+' '+mx.toFixed(1)+' '+p[1].toFixed(1)+' '+p[0].toFixed(1)+' '+p[1].toFixed(1);}).join(' ');
const table=(title:string,series:Series[],fmt:(n:number)=>string,note?:(i:number)=>string)=>'<details class="viz-table"><summary>View as table</summary><table><thead><tr><th>Period</th>'+series.map(s=>'<th>'+esc(s.name)+'</th>').join('')+(note?'<th>Change</th>':'')+'</tr></thead><tbody>'+series[0]!.points.map((p,i)=>'<tr><td>'+esc(p.label)+'</td>'+series.map(s=>'<td>'+esc(fmt(s.points[i]!.value))+'</td>').join('')+(note?'<td>'+esc(note(i))+'</td>':'')+'</tr>').join('')+'</tbody></table></details>';
const head=(id:string,title:string,sub?:string)=>'<figcaption><strong id="'+esc(id)+'-t">'+esc(title)+'</strong>'+(sub?'<span>'+esc(sub)+'</span>':'')+'</figcaption>';
const legend=(series:Series[])=>series.length>1?'<div class="gv-legend">'+series.map(s=>'<span class="gv-key gv-'+s.cls+'"><i></i>'+esc(s.name)+'</span>').join('')+'</div>':'';
export function areaChart(o:{id:string;title:string;subtitle?:string;series:Series[];format:(n:number)=>string;empty?:string}){
 const n=o.series[0]?.points.length??0;
 if(!n||o.series.every(s=>s.points.every(p=>p.value===0)))return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t">'+head(o.id,o.title,o.subtitle)+'<div class="viz-empty">'+esc(o.empty??'Nothing to show yet. This fills in as customers join.')+'</div></figure>';
 const max=nice(Math.max(...o.series.flatMap(s=>s.points.map(p=>p.value)))),iw=W-L-R,ih=H-T-B,step=n>1?iw/(n-1):iw;
 const x=(i:number)=>n>1?L+step*i:L+iw/2,y=(v:number)=>T+ih-(v/max)*ih;
 const grid=distinct([0,max/2,max],o.format).map(t=>'<line class="viz-grid" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(t).toFixed(1)+'" y2="'+y(t).toFixed(1)+'"/><text class="viz-ytick" x="'+(L-8)+'" y="'+(y(t)+4).toFixed(1)+'" text-anchor="end">'+esc(o.format(t))+'</text>').join('');
 const last=n-1,xl=[0,Math.floor(n/2),last].filter((v,i,a)=>a.indexOf(v)===i).map(i=>'<text class="viz-xtick" x="'+x(i).toFixed(1)+'" y="'+(H-8)+'" text-anchor="'+(i===0?'start':i===last?'end':'middle')+'">'+esc(o.series[0]!.points[i]!.label)+'</text>').join('');
 const defs='<defs>'+o.series.map(s=>'<linearGradient id="'+esc(o.id)+'-'+s.cls+'" class="gv-grad gv-'+s.cls+'" x1="0" y1="0" x2="0" y2="1"><stop class="a" offset="0"/><stop class="b" offset="1"/></linearGradient>').join('')+'</defs>';
 const paths=o.series.map(s=>{const c=s.points.map((p,i)=>[x(i),y(p.value)] as const);const d=smooth(c);return '<path class="gv-area gv-'+s.cls+'" fill="url(#'+esc(o.id)+'-'+s.cls+')" d="'+d+' L'+c[last]![0].toFixed(1)+' '+(T+ih)+' L'+c[0]![0].toFixed(1)+' '+(T+ih)+'Z"/><path class="gv-line gv-'+s.cls+'" pathLength="1" d="'+d+'"/>';}).join('');
 const dots=o.series.map(s=>'<circle class="gv-dot gv-'+s.cls+'" r="4.5" cx="0" cy="0" hidden/>').join('');
 const labelEnd=o.series.map(s=>{const p=s.points[last]!;return '<text class="viz-label" x="'+(x(last)-4).toFixed(1)+'" y="'+(y(p.value)-9).toFixed(1)+'" text-anchor="end">'+esc(o.format(p.value))+'</text>';}).join('');
 const data={xs:o.series[0]!.points.map((_,i)=>+x(i).toFixed(1)),labels:o.series[0]!.points.map(p=>p.label),series:o.series.map(s=>({name:s.name,cls:s.cls,ys:s.points.map(p=>+y(p.value).toFixed(1)),text:s.points.map(p=>o.format(p.value))})),w:W,h:H,t:T,b:B};
 const summary=o.title+'. '+o.series.map(s=>s.name+' now '+o.format(s.points[last]!.value)).join(', ')+'.';
 return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t" data-gv="'+esc(JSON.stringify(data))+'">'+head(o.id,o.title,o.subtitle)+legend(o.series)+'<div class="gv-wrap"><svg class="viz-svg" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(summary)+'" preserveAspectRatio="xMidYMid meet">'+defs+grid+paths+'<line class="gv-cross" y1="'+T+'" y2="'+(T+ih)+'" hidden/>'+dots+labelEnd+xl+'</svg><div class="gv-tip" hidden></div></div>'+table(o.title,o.series,o.format)+'</figure>';
}
// How each bar did against the one before it. The first has nothing to compare with, and the last is still filling up, so neither is judged.
export type Move='up'|'down'|'same'|'part';
export const trendOf=(p:P[]):Move[]=>p.map((x,i)=>i===p.length-1?'part':i===0||x.value===p[i-1]!.value?'same':x.value>p[i-1]!.value?'up':'down');
const partName=(period:string)=>period==='day'?'Today':'This '+period;
const trendWords=(m:Move,period:string)=>m==='up'?', better than the '+period+' before':m==='down'?', worse than the '+period+' before':m==='part'?', '+partName(period).toLowerCase()+' so far':'';
// People who joined (up) and left (down) on one shared scale, so the two can be compared by eye.
export function flowChart(o:{id:string;title:string;subtitle?:string;up:P[];down:P[];empty?:string}){
 const n=o.up.length,sum=(p:P[])=>p.reduce((a,x)=>a+x.value,0),ju=sum(o.up),jd=sum(o.down);
 if(!n||(!ju&&!jd))return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t">'+head(o.id,o.title,o.subtitle)+'<div class="viz-empty">'+esc(o.empty??'Nothing to show yet.')+'</div></figure>';
 // The smaller side keeps at least a fifth of the height, so a few departures stay visible beside many arrivals. Bars themselves share one scale.
 const mu=Math.max(...o.up.map(p=>p.value)),md=Math.max(...o.down.map(p=>p.value)),top=ju?Math.max(mu,md*.2):0,bot=jd?Math.max(md,mu*.2):0,iw=W-L-R,ih=H-T-B,step=iw/n,bw=Math.max(3,Math.min(26,step*0.62)),x=(i:number)=>L+step*i+step/2,y=(v:number)=>T+ih-((v+bot)/(top+bot))*ih,y0=y(0);
 const grid='<line class="viz-grid gv-zero" x1="'+L+'" x2="'+(W-R)+'" y1="'+y0.toFixed(1)+'" y2="'+y0.toFixed(1)+'"/><text class="viz-ytick" x="'+(L-8)+'" y="'+(y0+4).toFixed(1)+'" text-anchor="end">0</text>';
 const bar=(p:P,i:number,dir:1|-1)=>{if(!p.value)return '';const yy=y(dir*p.value),h=Math.abs(yy-y0),r=Math.min(5,bw/2,h),bx=(x(i)-bw/2).toFixed(1),w=(bw-2*r).toFixed(1),s=dir>0?1:0,k=dir>0?'-':'',m=dir>0?'':'-';
  return '<path class="gv-bar '+(dir>0?'gv-t-up':'gv-t-down gv-under')+'" d="M'+bx+' '+y0.toFixed(1)+'V'+(yy+dir*r).toFixed(1)+'a'+r+' '+r+' 0 0 '+s+' '+r+' '+k+r+'h'+w+'a'+r+' '+r+' 0 0 '+s+' '+r+' '+m+r+'V'+y0.toFixed(1)+'Z"><title>'+esc(p.label+': '+p.value+(dir>0?' joined':' left'))+'</title></path>';};
 const bars=o.up.map((p,i)=>bar(p,i,1)+bar(o.down[i]!,i,-1)).join('');
 const peak=(pts:P[],dir:1|-1)=>{const m=pts.reduce((a,p,i)=>p.value>pts[a]!.value?i:a,0),v=pts[m]!.value;return v?'<text class="viz-label" x="'+x(m).toFixed(1)+'" y="'+(y(dir*v)+(dir>0?-7:21)).toFixed(1)+'" text-anchor="middle">'+v+'</text>':'';};
 const last=n-1,xl=[0,Math.floor(n/2),last].filter((v,i,a)=>a.indexOf(v)===i).map(i=>'<text class="viz-xtick" x="'+x(i).toFixed(1)+'" y="'+(H+14)+'" text-anchor="'+(i===0?'start':i===last?'end':'middle')+'">'+esc(o.up[i]!.label)+'</text>').join('');
 return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t">'+head(o.id,o.title,o.subtitle)+'<div class="gv-legend"><span class="gv-key gv-t-up"><i></i>▲ '+ju+' joined</span><span class="gv-key gv-t-down"><i></i>▼ '+jd+' left</span></div><div class="gv-wrap"><svg class="viz-svg" viewBox="0 0 '+W+' '+(H+22)+'" role="img" aria-label="'+esc(o.title+'. '+ju+' joined, '+jd+' left.')+'" preserveAspectRatio="xMidYMid meet">'+grid+bars+peak(o.up,1)+peak(o.down,-1)+xl+'</svg></div>'+table(o.title,[{name:'Joined',cls:'s1',points:o.up},{name:'Left',cls:'s2',points:o.down}],String)+'</figure>';
}
// A change in words that are safe to read quickly: a percentage only when it means something (a real starting point, no losses, not thousands of percent).
export type Change={dir:'up'|'down'|'same';text:string};
export function change(now:number,before:number,fmt:(n:number)=>string):Change{
 if(now===before)return {dir:'same',text:'No change'};
 const dir=now>before?'up':'down',pct=before>0&&now>=0?Math.round(Math.abs(now-before)/before*100):NaN;
 return {dir,text:pct>=1&&pct<1000?pct+'%':pct===0?'under 1%':fmt(Math.abs(now-before))};
}
export function verdict(o:{range:string;joined:number;left:number;paying:Change;profit:Change;profitNow:string;any:boolean}){
 if(!o.any)return {tone:'same',title:'Nothing to compare yet',text:'This fills in once customers start paying.'};
 const p=o.paying.dir,m=o.profit.dir,n=(v:number)=>v+(v===1?' paying customer':' paying customers');
 const [tone,title]=p==='same'?(m==='same'?['same','Holding steady']:m==='up'?['up','Earning more']:['down','Earning less']):p!=='down'&&m!=='down'?['up','You’re growing']:p!=='up'&&m!=='up'?['down','You’re shrinking']:['same',p==='up'?'More customers, less profit':'Fewer customers, more profit'];
 const people=o.joined||o.left?n(o.joined)+' joined and '+o.left+' left':'Nobody joined or left';
 return {tone,title,text:people+' in the last '+o.range+'. Profit is '+o.profitNow+(m==='same'?', the same as':', '+m+' '+o.profit.text+' on')+' the '+o.range+' before.'};
}
export const verdictCard=(v:{tone:string;title:string;text:string})=>'<section class="card gv-verdict '+esc(v.tone)+'"><span class="gv-mark" aria-hidden="true">'+(v.tone==='up'?'▲':v.tone==='down'?'▼':'●')+'</span><div><strong>'+esc(v.title)+'</strong><p>'+esc(v.text)+'</p></div></section>';
export function barChart(o:{id:string;title:string;subtitle?:string;points:P[];format:(n:number)=>string;empty?:string;unit:string;trend?:string}){
 const pts=o.points,n=pts.length;
 if(!n||pts.every(p=>p.value===0))return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t">'+head(o.id,o.title,o.subtitle)+'<div class="viz-empty">'+esc(o.empty??'Nothing to show yet.')+'</div></figure>';
 const hi=Math.max(0,...pts.map(p=>p.value)),lo=Math.min(0,...pts.map(p=>p.value));const top=nice(hi),bot=lo<0?-nice(-lo):0,span=top-bot;
 const iw=W-L-R,ih=H-T-B,step=iw/n,y=(v:number)=>T+ih-((v-bot)/span)*ih,x=(i:number)=>L+step*i+step/2,y0=y(0);
 const ticks=bot<0?(pts.some(p=>p.value>0)?[bot,0,top]:[bot,0]):[0,top/2,top]; // nothing above zero: no second label on the zero line
 const grid=distinct(ticks,o.format).map(t=>'<line class="viz-grid'+(t===0?' gv-zero':'')+'" x1="'+L+'" x2="'+(W-R)+'" y1="'+y(t).toFixed(1)+'" y2="'+y(t).toFixed(1)+'"/><text class="viz-ytick" x="'+(L-8)+'" y="'+(y(t)+4).toFixed(1)+'" text-anchor="end">'+esc(o.format(t))+'</text>').join('');
 const bw=Math.max(3,Math.min(26,step*0.62)),r=Math.min(5,bw/2);const move=o.trend?trendOf(pts):null;
 const bars=pts.map((p,i)=>{if(p.value===0)return '';const yy=y(p.value),pos=p.value>0,h=Math.abs(yy-y0),bx=x(i)-bw/2,rr=Math.min(r,h);
  const d=pos?'M'+bx.toFixed(1)+' '+y0.toFixed(1)+'V'+(yy+rr).toFixed(1)+'a'+rr+' '+rr+' 0 0 1 '+rr+' -'+rr+'h'+(bw-2*rr).toFixed(1)+'a'+rr+' '+rr+' 0 0 1 '+rr+' '+rr+'V'+y0.toFixed(1)+'Z':'M'+bx.toFixed(1)+' '+y0.toFixed(1)+'V'+(yy-rr).toFixed(1)+'a'+rr+' '+rr+' 0 0 0 '+rr+' '+rr+'h'+(bw-2*rr).toFixed(1)+'a'+rr+' '+rr+' 0 0 0 '+rr+' -'+rr+'V'+y0.toFixed(1)+'Z';
  return '<path class="gv-bar '+(!pos?'gv-neg':move?'gv-t-'+move[i]:'gv-s1')+'" d="'+d+'"><title>'+esc(p.label+': '+o.format(p.value)+(move?trendWords(move[i]!,o.trend!):''))+'</title></path>';}).join('');
 const last=n-1,xl=[0,Math.floor(n/2),last].filter((v,i,a)=>a.indexOf(v)===i).map(i=>'<text class="viz-xtick" x="'+x(i).toFixed(1)+'" y="'+(H-8)+'" text-anchor="'+(i===0?'start':i===last?'end':'middle')+'">'+esc(pts[i]!.label)+'</text>').join('');
 const maxI=pts.reduce((m,p,i)=>p.value>pts[m]!.value?i:m,0);const peak=pts[maxI]!.value>0?'<text class="viz-label" x="'+x(maxI).toFixed(1)+'" y="'+(y(pts[maxI]!.value)-8).toFixed(1)+'" text-anchor="middle">'+esc(o.format(pts[maxI]!.value))+'</text>':'';
 return '<figure class="viz gv" aria-labelledby="'+esc(o.id)+'-t">'+head(o.id,o.title,o.subtitle)+(move?'<div class="gv-legend"><span class="gv-key gv-t-up"><i></i>▲ Better than the '+esc(o.trend)+' before</span><span class="gv-key gv-t-down"><i></i>▼ Worse'+(lo<0?', or a loss':'')+'</span><span class="gv-key gv-t-part"><i></i>First, same or unfinished</span>'+'</div>':'')+'<div class="gv-wrap"><svg class="viz-svg" viewBox="0 0 '+W+' '+H+'" role="img" aria-label="'+esc(o.title+'. Total '+o.format(pts.reduce((a,p)=>a+p.value,0))+'. Best '+pts[maxI]!.label+' '+o.format(pts[maxI]!.value)+'.')+'" preserveAspectRatio="xMidYMid meet">'+grid+bars+peak+xl+'</svg></div>'+table(o.title,[{name:o.unit,cls:'s1',points:pts}],o.format,move?(i=>trendWords(move[i]!,o.trend!).replace(/^, /,'')):undefined)+'</figure>';
}
export function sparkline(points:number[]){
 if(points.length<2||points.every(v=>v===0))return '<svg class="gv-spark" viewBox="0 0 120 36" preserveAspectRatio="xMinYMid meet" aria-hidden="true"><line class="viz-grid" x1="0" x2="120" y1="30" y2="30"/></svg>';
 const hi=Math.max(...points),lo=Math.min(...points),span=hi-lo||1,c=points.map((v,i)=>[2+i*(116/(points.length-1)),32-((v-lo)/span)*26] as const);const d=smooth(c);
 return '<svg class="gv-spark" viewBox="0 0 120 36" preserveAspectRatio="xMinYMid meet" aria-hidden="true"><defs><linearGradient id="sp" class="gv-grad gv-s1" x1="0" y1="0" x2="0" y2="1"><stop class="a" offset="0"/><stop class="b" offset="1"/></linearGradient></defs><path class="gv-area gv-s1" fill="url(#sp)" d="'+d+' L'+c.at(-1)![0].toFixed(1)+' 36 L2 36Z"/><path class="gv-line gv-s1" pathLength="1" d="'+d+'"/></svg>';
}
export function kpi(o:{label:string;value:string;sub:string;spark:number[];tip:string;good?:boolean|null;change?:Change}){
 return '<article class="card kpi"><div class="label" data-tip="'+esc(o.tip)+'">'+esc(o.label)+'</div><div class="stat">'+esc(o.value)+'</div>'+sparkline(o.spark)+(o.change?'<div class="gv-change '+o.change.dir+'">'+(o.change.dir==='up'?'<span role="img" aria-label="Up">▲</span> ':o.change.dir==='down'?'<span role="img" aria-label="Down">▼</span> ':'')+esc(o.change.text)+'</div>':'')+'<div class="kpi-sub'+(o.good===true?' up':o.good===false?' down':'')+'">'+esc(o.sub)+'</div></article>';
}
export const signed=(n:number,fmt:(n:number)=>string)=>(n>0?'+':n<0?'−':'')+fmt(Math.abs(n));
