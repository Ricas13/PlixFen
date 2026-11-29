// Progressive enhancement only; every page works without JavaScript.
(()=>{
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
