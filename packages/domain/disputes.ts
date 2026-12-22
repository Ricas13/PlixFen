import {verifyStripeSignature} from './stripe-checkout.ts';
import {isSupportedCurrency} from './currency.ts';
// Chargebacks (payment disputes) as reported by the processors. Parsing only: the evidence comes from a verified signature (Stripe) or an authenticated
// webhook (PayPal) and is checked for shape before anything is stored.
export type DisputeState='open'|'under_review'|'won'|'lost'|'closed';
export type DisputeEvidence=Readonly<{provider:'stripe'|'paypal';eventId:string;account:string;externalId:string;paymentId:string;amountMinor:number;currency:string;reason:string;state:DisputeState;dueBy:Date|null}>;
const bad=()=>new Error('invalid_dispute_event');
const obj=(x:unknown):Record<string,unknown>=>{if(!x||typeof x!=='object'||Array.isArray(x))throw bad();return x as Record<string,unknown>;};
const str=(x:unknown,re:RegExp)=>{if(typeof x!=='string'||!re.test(x))throw bad();return x;};
const reason=(x:unknown)=>typeof x==='string'?x.toLowerCase().replace(/[^a-z0-9_ -]/g,'').slice(0,60):'';
const stripeState:Record<string,DisputeState>={needs_response:'open',warning_needs_response:'open',under_review:'under_review',warning_under_review:'under_review',won:'won',lost:'lost',charge_refunded:'closed',warning_closed:'closed'};
export const disputeEventTypes=['charge.dispute.created','charge.dispute.updated','charge.dispute.closed'];
export function parseStripeDispute(raw:Buffer,header:string,secret:string,nowSeconds?:number):DisputeEvidence|null{
 verifyStripeSignature(raw,header,secret,nowSeconds);const event=obj(JSON.parse(raw.toString('utf8')));
 if(typeof event.type!=='string'||!disputeEventTypes.includes(event.type))return null;
 if(event.livemode!==false)throw new Error('live_payments_disabled');
 const d=obj(obj(event.data).object);if(typeof d.payment_intent!=='string'||!isSupportedCurrency(String(d.currency??'').toUpperCase()))return null; // not a PlixFen sale
 if(d.livemode!==false||!Number.isSafeInteger(d.amount)||Number(d.amount)<1)throw bad();
 const status=typeof d.status==='string'?stripeState[d.status]:undefined;if(!status)throw bad();
 const currency=String(d.currency??'').toUpperCase();if(!isSupportedCurrency(currency))throw bad();
 const due=Number(obj(d.evidence_details??{}).due_by);
 return {provider:'stripe',eventId:str(event.id,/^evt_[a-zA-Z0-9_]+$/),account:str(event.account,/^acct_[a-zA-Z0-9]+$/),externalId:str(d.id,/^(dp|pdp)_[a-zA-Z0-9_]+$/),paymentId:str(d.payment_intent,/^pi_[a-zA-Z0-9_]+$/),amountMinor:Number(d.amount),currency,reason:reason(d.reason),state:status,dueBy:Number.isSafeInteger(due)&&due>0?new Date(due*1000):null};
}
const minor=(v:unknown)=>{const t=String(v??'');if(!/^\d{1,9}(\.\d{1,2})?$/.test(t))throw bad();const [w,f='']=t.split('.');const n=Number(w)*100+Number(f.padEnd(2,'0'));if(!Number.isSafeInteger(n)||n<1)throw bad();return n;};
// PayPal: CUSTOMER.DISPUTE.CREATED / UPDATED / RESOLVED. The disputed transaction is the capture id we stored as the payment id.
export function parsePayPalDispute(event:unknown,account:string):DisputeEvidence|null{
 const e=obj(event);if(typeof e.event_type!=='string'||!/^CUSTOMER\.DISPUTE\.(CREATED|UPDATED|RESOLVED)$/.test(e.event_type))return null;
 const d=obj(e.resource);const tx=Array.isArray(d.disputed_transactions)?obj(d.disputed_transactions[0]):null;if(!tx)throw bad();
 const amt=obj(d.dispute_amount);const currency=String(amt.currency_code??'').toUpperCase();if(!isSupportedCurrency(currency))throw bad();
 const status=String(d.status??'');const outcome=String(obj(d.dispute_outcome??{}).outcome_code??'');
 const state:DisputeState=status==='RESOLVED'?(outcome==='RESOLVED_SELLER_FAVOUR'?'won':outcome==='RESOLVED_BUYER_FAVOUR'?'lost':'closed'):status==='UNDER_REVIEW'?'under_review':'open';
 const due=typeof d.seller_response_due_date==='string'?new Date(d.seller_response_due_date):null;
 return {provider:'paypal',eventId:str(e.id,/^WH-[A-Za-z0-9-]+$/),account,externalId:str(d.dispute_id,/^PP-D-[A-Za-z0-9-]+$/),paymentId:str(tx.seller_transaction_id,/^[A-Za-z0-9]{6,40}$/),amountMinor:minor(amt.value),currency,reason:reason(d.reason),state,dueBy:due&&!Number.isNaN(due.getTime())?due:null};
}
// A dispute only moves forward: a late "open" event must never reopen one that is already decided.
export const isFinal=(s:DisputeState)=>s==='won'||s==='lost'||s==='closed';
export const nextState=(current:DisputeState|null,incoming:DisputeState):DisputeState=>current&&isFinal(current)&&!isFinal(incoming)?current:incoming;
export const stateLabel:Record<DisputeState,string>={open:'Needs your response',under_review:'With the bank',won:'Won',lost:'Lost',closed:'Closed'};
