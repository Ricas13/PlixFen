// "Why does this customer have (or not have) access?" A plain-language explanation built from the same facts the access engine uses. Read-only.
export type Hold={source:string;reason:string};
export type SubFacts={id:string;plan:string;location:string;state:string;periodStart:Date;periodEnd:Date;price:string;holds:Hold[];resellerAllowed:boolean;resellerReason:string;deliveryState:string|null;missingLibraries:string[];provisioning:string|null;failedJobs:number;lastJobError:string|null};
export type Facts={customer:string;subscriptions:SubFacts[];openPaymentChecks:number;recentPayment:{amount:string;at:Date}|null;now?:Date};
export type Reason={ok:boolean;text:string};
export type Explained={verdict:'has_access'|'no_access'|'none';headline:string;plans:{plan:string;location:string;verdict:'has_access'|'no_access';reasons:Reason[];fixes:string[]}[];notes:string[]};
const holdText:Record<string,string>={admin:'An administrator paused this access',dispute:'The customer’s bank is disputing a payment',reseller:'The reseller’s agreement is suspended',migration:'A server migration is in progress'};
const day=(d:Date)=>d.toISOString().slice(0,10);
const stateText:Record<string,string>={pending_payment:'The purchase was never completed (still waiting for payment).',expired:'The plan ended and has not been renewed.',cancelled:'The plan was cancelled.',trial:'A trial.',paid:'Paid.'};
export function explainAccess(f:Facts):Explained{
 const now=f.now??new Date();const plans:Explained['plans']=[];
 for(const s of f.subscriptions){
  const reasons:Reason[]=[],fixes:string[]=[];
  const paid=s.state==='paid'||s.state==='trial';reasons.push({ok:paid,text:paid?(s.state==='trial'?'On a trial.':'The plan is paid.'):(stateText[s.state]??'The plan is not active ('+s.state+').')});
  if(!paid)fixes.push(s.state==='pending_payment'?'Ask the customer to finish checkout, or record their payment (Customers > Give access or record a payment).':'Renew it: the customer can pay again, or add days by hand.');
  if(paid){const started=s.periodStart.getTime()<=now.getTime(),ended=s.periodEnd.getTime()<=now.getTime();
   reasons.push({ok:started&&!ended,text:ended?'The plan ended on '+day(s.periodEnd)+'.':!started?'The plan starts on '+day(s.periodStart)+'.':'Active until '+day(s.periodEnd)+'.'});if(ended)fixes.push('Renew it: the customer can pay again, or add days by hand.');}
  for(const h of s.holds){reasons.push({ok:false,text:(holdText[h.source]??'Access is on hold')+(h.reason?' ('+h.reason+')':'')+'.'});fixes.push(h.source==='dispute'?'Respond to the dispute in Stripe or PayPal; access returns automatically if you win.':h.source==='admin'?'Restore it under Operations.':'Resolve the cause, then access returns on its own.');}
  if(!s.holds.length)reasons.push({ok:true,text:'Nothing is holding it back.'});
  reasons.push({ok:s.resellerAllowed,text:s.resellerAllowed?'The seller’s agreement is in good standing.':'The seller’s agreement does not allow access right now'+(s.resellerReason?' ('+s.resellerReason+')':'')+'.'});if(!s.resellerAllowed)fixes.push('The reseller needs to renew their membership or credits, or the administrator can restore them.');
  const entitled=paid&&s.periodStart.getTime()<=now.getTime()&&s.periodEnd.getTime()>now.getTime()&&!s.holds.length&&s.resellerAllowed;
  if(s.missingLibraries.length){reasons.push({ok:false,text:'Some libraries are not set up on that server ('+s.missingLibraries.length+'), so they cannot be delivered.'});fixes.push('Map the library groups to real libraries (Library groups).');}
  if(entitled){
   const delivered=s.provisioning==='ready'||s.provisioning==='verified'||s.deliveryState==='verified';
   reasons.push({ok:delivered,text:delivered?'The media account is set up on '+s.location+'.':s.failedJobs?'Setting up the media account failed'+(s.lastJobError?' ('+s.lastJobError+')':'')+'.':'The media account is still being set up'+(s.deliveryState?' ('+s.deliveryState.replace(/_/g,' ')+')':'')+'.'});
   if(!delivered)fixes.push(s.failedJobs?'Open Operations and retry the failed job; check the media server is online.':'Wait a minute: the background worker is setting it up. If it stays like this, check the worker and the media server.');}
  plans.push({plan:s.plan,location:s.location,verdict:entitled?'has_access':'no_access',reasons,fixes:[...new Set(fixes)]});
 }
 const notes:string[]=[];if(f.openPaymentChecks)notes.push(f.openPaymentChecks+' payment(s) for this seller need checking (Payments), which may relate to this customer.');
 if(f.recentPayment)notes.push('Last payment: '+f.recentPayment.amount+' on '+day(f.recentPayment.at)+'.');
 const any=plans.some(p=>p.verdict==='has_access');
 return {verdict:!plans.length?'none':any?'has_access':'no_access',headline:!plans.length?f.customer+' has no plan yet.':any?f.customer+' has access.':f.customer+' does not have access right now.',plans,notes};
}
