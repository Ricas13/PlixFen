// Progressive enhancement only; every page works without JavaScript.
(()=>{
 document.querySelectorAll('[data-w]').forEach(e=>{e.style.width=e.getAttribute('data-w')+'%';});
 const ar=document.querySelector('[data-autorefresh]');
 if(ar){const sec=Math.max(5,Number(ar.getAttribute('data-autorefresh'))||20);setInterval(()=>{const a=document.activeElement;if(document.hidden||(a&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))||document.querySelector('details[open]'))return;location.reload();},sec*1000);}
 // Theme toggle: dark glass by default, light is a stored preference.
 const root=document.documentElement,isLight=()=>root.getAttribute('data-theme')==='light';
 const host=document.querySelector('.top')||document.querySelector('.shop-top');
 if(host){const b=document.createElement('button');b.type='button';b.className='theme-toggle';b.style.marginLeft='auto';
  const label=()=>{b.textContent=isLight()?'☾ Dark':'☀ Light';b.setAttribute('aria-label',isLight()?'Switch to dark theme':'Switch to light theme');};label();
  b.addEventListener('click',()=>{if(isLight())root.removeAttribute('data-theme');else root.setAttribute('data-theme','light');try{localStorage.setItem('pf-theme',isLight()?'light':'dark');}catch(e){}label();});host.appendChild(b);}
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
// Guided onboarding coachmark: spotlight the target element and keep the tip card in view. Works without JS as a plain card.
(()=>{
 const card=document.querySelector('[data-coach]');if(!card)return;
 const parts=(card.dataset.target||'').split(/,(?![^\[]*\])/).map(x=>x.trim()).filter(Boolean);
 let target=null;for(const sel of parts){try{const el=document.querySelector('main '+sel)||document.querySelector(sel);if(el){target=el;break;}}catch{/* invalid selector: ignore */}}
 card.tabIndex=-1;card.focus({preventScroll:true});
 const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
 addEventListener('keydown',e=>{if(e.key==='Escape'){const c=card.querySelector('.coach-close');if(c)c.click();}});
 if(!target)return;
 const big=()=>{const r=target.getBoundingClientRect();return r.width*r.height>innerWidth*innerHeight*0.55||target.tagName==='MAIN';};
 if(big())return; // a whole page: just show the card
 const spot=document.createElement('div');spot.className='coach-spot';document.body.appendChild(spot);
 const place=()=>{const r=target.getBoundingClientRect(),pad=10;Object.assign(spot.style,{top:(r.top-pad)+'px',left:(r.left-pad)+'px',width:(r.width+pad*2)+'px',height:(r.height+pad*2)+'px'});};
 const narrow=matchMedia('(max-width: 760px)').matches;
 target.scrollIntoView({behavior:reduce?'auto':'smooth',block:narrow?'start':'center'});if(narrow)setTimeout(()=>scrollBy(0,-90),50);
 place();let raf=0;const upd=()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(place);};
 addEventListener('scroll',upd,{passive:true});addEventListener('resize',upd);setTimeout(place,500);setTimeout(place,900);
})();
