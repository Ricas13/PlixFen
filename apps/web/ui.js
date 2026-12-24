// Progressive enhancement only; every page works without JavaScript.
(()=>{

 document.documentElement.classList.add('js');
 // Help balloons: one floating element for every [data-tip], so nothing is clipped by scrolling containers.
 const box=document.createElement('div');box.className='tipbox';box.setAttribute('role','tooltip');box.hidden=true;document.body.appendChild(box);let cur=null;
 const place=el=>{box.textContent=el.getAttribute('data-tip');box.hidden=false;const r=el.getBoundingClientRect(),b=box.getBoundingClientRect(),m=10;let x=r.left+r.width/2-b.width/2;x=Math.max(m,Math.min(x,innerWidth-b.width-m));let y=r.top-b.height-10,below=false;if(y<m){y=r.bottom+10;below=true;}box.style.left=x+'px';box.style.top=y+'px';box.classList.toggle('below',below);box.style.setProperty('--ax',Math.max(14,Math.min(b.width-14,r.left+r.width/2-x))+'px');box.classList.add('show');cur=el;};
 const hide=()=>{box.classList.remove('show');box.hidden=true;cur=null;};
 document.addEventListener('pointerover',e=>{const el=e.target.closest&&e.target.closest('[data-tip]');if(el&&el!==cur&&e.pointerType!=='touch')place(el);else if(!el&&cur)hide();});
 document.addEventListener('focusin',e=>{const el=e.target.closest&&e.target.closest('[data-tip]');if(el)place(el);});
 document.addEventListener('focusout',hide);document.addEventListener('keydown',e=>{if(e.key==='Escape')hide();});document.addEventListener('scroll',()=>{if(!cur)return;const r=cur.getBoundingClientRect();if(r.bottom<0||r.top>innerHeight)hide();else place(cur);},{passive:true,capture:true});
 document.addEventListener('pointerdown',e=>{const el=e.target.closest&&e.target.closest('.tip');if(el&&e.pointerType==='touch'){e.preventDefault();cur===el?hide():(el.focus(),place(el));}else if(!e.target.closest('[data-tip]'))hide();});
 // Motion polish (skipped entirely for people who ask for reduced motion).
 const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
 if(!reduceMotion&&'IntersectionObserver' in window){
  const vh=innerHeight;
  const countUp=el=>{const t=el.textContent.trim(),m=t.match(/^([^\d-]*)(-?[\d,]*\.?\d+)(.*)$/);if(!m)return;const target=parseFloat(m[2].replace(/,/g,''));if(!isFinite(target)||target===0||Math.abs(target)>1e12)return;const dec=(m[2].split('.')[1]||'').length,grp=m[2].includes(',');
   const start=performance.now(),dur=900,fmt=v=>(grp||Math.abs(target)>=1000?v.toLocaleString('en-GB',{minimumFractionDigits:dec,maximumFractionDigits:dec}):v.toFixed(dec));
   const tick=now=>{const k=Math.min(1,(now-start)/dur),e=1-Math.pow(1-k,3);el.textContent=m[1]+fmt(target*e)+m[3];if(k<1)requestAnimationFrame(tick);else el.textContent=t;};requestAnimationFrame(tick);};
  const reveal=document.querySelectorAll('.main>*:not(h1):not(.top):not(.banner), .grid>*, .viz-grid-2>*, .stream, .table-wrap tbody tr, .gv-toprow');
  const io=new IntersectionObserver(entries=>{let n=0;for(const e of entries){if(!e.isIntersecting)continue;const el=e.target;io.unobserve(el);const d=Math.min(n++*60,360);el.style.animationDelay=d+'ms';el.classList.remove('pre');el.classList.add('reveal');if(el.matches('.stat'))countUp(el);el.querySelectorAll&&el.querySelectorAll('.stat').forEach(countUp);}},{rootMargin:'0px 0px -6% 0px',threshold:0.05});
  reveal.forEach(el=>{const r=el.getBoundingClientRect();if(r.top>vh*0.92){el.classList.add('pre');io.observe(el);}});
  document.querySelectorAll('.stat').forEach(el=>{if(!el.closest('.pre'))countUp(el);});
  setTimeout(()=>document.querySelectorAll('.pre').forEach(el=>{el.classList.remove('pre');}),5000);
 }

 // Growth charts: staggered bar growth and a hover crosshair with a readout.
 document.querySelectorAll('.gv-bar').forEach((b,i)=>{b.style.animationDelay=Math.min(i*30,600)+'ms';});
 document.querySelectorAll('.gv-line').forEach(l=>{l.style.strokeDasharray='1';l.style.strokeDashoffset='1';l.getBoundingClientRect();l.style.transition='stroke-dashoffset 1.2s cubic-bezier(.32,.72,0,1)';requestAnimationFrame(()=>{l.style.strokeDashoffset='0';});});
 document.querySelectorAll('figure.gv[data-gv]').forEach(fig=>{
  let d;try{d=JSON.parse(fig.getAttribute('data-gv'));}catch{return;}
  const svg=fig.querySelector('svg'),wrap=fig.querySelector('.gv-wrap'),tip=fig.querySelector('.gv-tip'),cross=svg.querySelector('.gv-cross'),dots=[...svg.querySelectorAll('.gv-dot')];if(!svg||!tip)return;
  const move=e=>{const r=svg.getBoundingClientRect(),sx=(e.clientX-r.left)*d.w/r.width;let k=0,best=1e9;d.xs.forEach((x,i)=>{const dd=Math.abs(x-sx);if(dd<best){best=dd;k=i;}});
   cross.removeAttribute('hidden');cross.setAttribute('x1',d.xs[k]);cross.setAttribute('x2',d.xs[k]);dots.forEach((c,j)=>{c.removeAttribute('hidden');c.setAttribute('cx',d.xs[k]);c.setAttribute('cy',d.series[j].ys[k]);});
   tip.hidden=false;tip.textContent='';const t=document.createElement('strong');t.textContent=d.labels[k];tip.appendChild(t);d.series.forEach(se=>{const row=document.createElement('span');row.textContent=(d.series.length>1?se.name+': ':'')+se.text[k];tip.appendChild(row);});
   const wr=wrap.getBoundingClientRect(),px=d.xs[k]/d.w*r.width+(r.left-wr.left);const tw=tip.offsetWidth;tip.style.left=Math.max(0,Math.min(px-tw/2,wr.width-tw))+'px';tip.style.top='4px';};
  const leave=()=>{cross.setAttribute('hidden','');dots.forEach(c=>c.setAttribute('hidden',''));tip.hidden=true;};
  svg.addEventListener('pointermove',move);svg.addEventListener('pointerdown',move);svg.addEventListener('pointerleave',leave);});
 // Copy buttons for links people are meant to share.
 document.querySelectorAll('input[data-copy]').forEach(i=>{if(i.value.startsWith('/'))i.value=location.origin+i.value;const row=document.createElement('span'),b=document.createElement('button');row.className='copy-row';i.replaceWith(row);b.type='button';b.className='button small';b.textContent=i.getAttribute('data-copy-label')||'Copy';row.append(i,b);b.addEventListener('click',async()=>{i.select();try{await navigator.clipboard.writeText(i.value);}catch{try{document.execCommand('copy');}catch{return;}}b.textContent='✓';setTimeout(()=>{b.textContent=i.getAttribute('data-copy-label')||'Copy';},1600);});});
 document.querySelectorAll('[data-w]').forEach(e=>{e.style.width=e.getAttribute('data-w')+'%';});
 const ar=document.querySelector('[data-autorefresh]');
 if(ar){const sec=Math.max(5,Number(ar.getAttribute('data-autorefresh'))||20);setInterval(()=>{const a=document.activeElement;if(document.hidden||(a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))||document.querySelector('details[open]'))return;location.reload();},sec*1000);}
 // Theme toggle: dark glass by default, light is a stored preference.
 const root=document.documentElement,isLight=()=>root.getAttribute('data-theme')==='light';
 const host=document.querySelector('.top')||document.querySelector('.shop-top');
 if(host){const b=document.createElement('button');b.type='button';b.className='theme-toggle';b.style.marginLeft='auto';
  const words={es:['Oscuro','Claro'],pt:['Escuro','Claro'],fr:['Sombre','Clair'],de:['Dunkel','Hell']}[root.lang]||['Dark','Light'];
  const label=()=>{const w=isLight()?words[0]:words[1];b.textContent=(isLight()?'☾ ':'☀ ')+w;b.setAttribute('aria-label',words[0]==='Dark'?'Switch to '+w.toLowerCase()+' theme':w);};label();
  b.addEventListener('click',()=>{root.classList.add('theming');setTimeout(()=>root.classList.remove('theming'),450);if(isLight())root.removeAttribute('data-theme');else root.setAttribute('data-theme','light');try{localStorage.setItem('pf-theme',isLight()?'light':'dark');}catch(e){}label();});host.appendChild(b);}
 const h1=document.querySelector('.main h1'),top=document.querySelector('.top');
 if(top&&h1){const t=document.createElement('span');t.className='top-title';t.textContent=h1.textContent;top.appendChild(t);
  if('IntersectionObserver' in window)new IntersectionObserver(([e])=>document.body.classList.toggle('title-hidden',!e.isIntersecting),{rootMargin:'-60px 0px 0px 0px'}).observe(h1);}
 let ticking=false;addEventListener('scroll',()=>{if(ticking)return;ticking=true;requestAnimationFrame(()=>{document.body.classList.toggle('scrolled',scrollY>4);ticking=false;});},{passive:true});
 // Prevent double submits and give immediate feedback.
 document.addEventListener('submit',e=>{const f=e.target;if(!(f instanceof HTMLFormElement)||e.defaultPrevented)return;const b=f.querySelector('button:not([type=button])');if(!b)return;if(f.dataset.busy){e.preventDefault();return;}f.dataset.busy='1';setTimeout(()=>b.setAttribute('aria-busy','true'),0);});
 addEventListener('pageshow',e=>{if(e.persisted)document.querySelectorAll('form[data-busy]').forEach(f=>{delete f.dataset.busy;f.querySelectorAll('[aria-busy]').forEach(b=>b.removeAttribute('aria-busy'));});});
 // Bottom sheet: close on backdrop tap or Escape.
 document.addEventListener('click',e=>{if(e.target instanceof Element&&e.target.matches('.sheet-backdrop')){e.target.closest('details')?.removeAttribute('open');}});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')document.querySelectorAll('details.sheet[open]').forEach(d=>d.removeAttribute('open'));});
})();
(()=>{const badges=document.querySelectorAll('[data-inbox-badge]');if(!badges.length)return;fetch('/inbox/count',{credentials:'same-origin'}).then(r=>r.ok?r.json():null).then(d=>{if(d&&d.unread>0)badges.forEach(b=>{b.textContent=d.unread>99?'99+':String(d.unread);b.hidden=false;});}).catch(()=>{});})();
document.addEventListener('click',e=>{if(e.target instanceof Element&&e.target.closest('[data-print]'))window.print();});
// Guided tour: dim and blur everything except the current element, and float a balloon next to it. Works without JS as a plain card.
(()=>{
 const card=document.querySelector('[data-coach]');if(!card)return;
 const welcome=card.hasAttribute('data-welcome');
 const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches,narrow=()=>matchMedia('(max-width: 760px)').matches;
 const parts=(card.dataset.target||'').split(/,(?![^\[]*\])/).map(x=>x.trim()).filter(Boolean);
 let target=null;if(!welcome)for(const sel of parts){try{const el=document.querySelector('main '+sel)||document.querySelector(sel);if(el){target=el;break;}}catch{/* invalid selector: ignore */}}
 card.tabIndex=-1;
 (welcome?card.querySelector('.coach-next')||card:card).focus({preventScroll:true}); // steps focus the balloon itself (arrow keys / Esc work from there); the welcome focuses its button
 const act=sel=>{const a=card.querySelector(sel);if(a){a.click();return true;}return false;};
 addEventListener('keydown',e=>{if(e.target&&/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))return;
  if(e.key==='Escape')act('.coach-close')||card.querySelector('.coach-sub form:last-child button,.coach-actions form button')?.click();
  else if(e.key==='ArrowRight')act('.coach-next');else if(e.key==='ArrowLeft')act('.coach-back');});
 // Four dim-and-blur panels around a hole (or one panel over the whole page when the target is the whole page / there is none).
 const mk=c=>{const d=document.createElement('div');d.className='coach-shade '+c;document.body.appendChild(d);return d;};
 const sh={t:mk('t'),b:mk('b'),l:mk('l'),r:mk('r')};
 const ring=document.createElement('div');ring.className='coach-spot';document.body.appendChild(ring);
 const rect=el=>{const r=el.getBoundingClientRect();return r;};
 const big=()=>{if(!target)return true;const r=rect(target);return r.width*r.height>innerWidth*innerHeight*0.6||target.tagName==='MAIN';};
 const box=(d,x,y,w,h)=>Object.assign(d.style,{left:x+'px',top:y+'px',width:Math.max(0,w)+'px',height:Math.max(0,h)+'px'});
 const place=()=>{
  const W=innerWidth,H=innerHeight,cw=card.offsetWidth,ch=card.offsetHeight,m=16;
  if(big()){box(sh.t,0,0,W,H);box(sh.b,0,0,0,0);box(sh.l,0,0,0,0);box(sh.r,0,0,0,0);ring.style.display='none';
   card.dataset.side='center';if(!narrow())Object.assign(card.style,{left:Math.max(m,(W-cw)/2)+'px',top:Math.max(m,(H-ch)/2)+'px',right:'auto',bottom:'auto'});return;}
  const pad=10,r=rect(target),x=r.left-pad,y=r.top-pad,w=r.width+pad*2,h=r.height+pad*2;
  box(sh.t,0,0,W,y);box(sh.b,0,y+h,W,H-(y+h));box(sh.l,0,y,x,h);box(sh.r,x+w,y,W-(x+w),h);
  Object.assign(ring.style,{display:'block',left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
  if(narrow()){card.dataset.side='bottom';return;}
  // Balloon next to the highlighted element: right, left, below, above; otherwise tucked into the corner.
  // The balloon narrows (down to 290px) to fit beside the element when there is not quite room at full width.
  card.style.width='';const full=card.offsetWidth,gap=18,fit=room=>room>=full?full:room>=290?room:0;
  const roomR=W-m-(x+w+gap),roomL=x-gap-m,wR=fit(roomR),wL=fit(roomL);
  let side='corner',L=W-cw-24,T=H-ch-24;
  const setW=v=>{card.style.width=v+'px';return {cw:card.offsetWidth,ch:card.offsetHeight};};
  const clampY=(v,hh)=>Math.min(Math.max(m,v),H-hh-m),clampX=(v,ww)=>Math.min(Math.max(m,v),W-ww-m);
  if(wR){const d=setW(wR);side='right';L=x+w+gap;T=clampY(y+h/2-d.ch/2,d.ch);}
  else if(wL){const d=setW(wL);side='left';L=x-gap-d.cw;T=clampY(y+h/2-d.ch/2,d.ch);}
  else if(y+h+gap+ch<=H-m){side='below';T=y+h+gap;L=clampX(x+w/2-cw/2,cw);}
  else if(y-gap-ch>=m){side='above';T=y-gap-ch;L=clampX(x+w/2-cw/2,cw);}
  card.dataset.side=side;Object.assign(card.style,{left:L+'px',top:T+'px',right:'auto',bottom:'auto'});
  // The balloon's pointer aims at the middle of the highlighted element.
  const cw2=card.offsetWidth,ch2=card.offsetHeight;card.style.setProperty('--ax',Math.min(Math.max(24,x+w/2-L),cw2-24)+'px');card.style.setProperty('--ay',Math.min(Math.max(24,y+h/2-T),ch2-24)+'px');
 };
 if(target&&!big()){const nw=narrow();
  // Phones: the balloon is docked at the bottom, so add room below the page and scroll the element up to just under the header, so the balloon never covers it.
  if(nw){const sp=document.createElement('div');sp.setAttribute('aria-hidden','true');sp.className='coach-spacer';sp.style.height=(card.offsetHeight+150)+'px';(document.querySelector('main')||document.body).appendChild(sp);
   const hdr=document.querySelector('.top'),off=(hdr?hdr.getBoundingClientRect().bottom:90)+14;
   const to=()=>scrollBy({top:target.getBoundingClientRect().top-off,behavior:reduce?'auto':'smooth'});to();setTimeout(to,450);}
  else target.scrollIntoView({behavior:reduce?'auto':'smooth',block:'center'});}
 place();let raf=0;const upd=()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(place);};
 addEventListener('scroll',upd,{passive:true});addEventListener('resize',upd);setTimeout(place,350);setTimeout(place,750);setTimeout(place,1200);
 document.body.classList.add('touring');
})();

// Press / anywhere (outside a form field) to jump to search.
addEventListener('keydown',e=>{if(e.key!=='/'||e.ctrlKey||e.metaKey||e.altKey)return;const t=e.target;if(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable))return;const b=document.querySelector('.searchbox input');if(b){e.preventDefault();b.focus();}});
