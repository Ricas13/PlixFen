export async function submitStripeTestRefund(input:{key:string;account:string;paymentId:string;amount:number;requestId:string},fetcher:typeof fetch=fetch){
 if(!/^(sk|rk)_test_/.test(input.key)||!/^acct_[a-zA-Z0-9]+$/.test(input.account)||!/^pi_[a-zA-Z0-9_]+$/.test(input.paymentId)||!Number.isSafeInteger(input.amount)||input.amount<1||!(/^[a-f0-9-]{36}$/i).test(input.requestId))throw Error('invalid_refund_request');
 const response=await fetcher('https://api.stripe.com/v1/refunds',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+input.key,'Stripe-Account':input.account,'Stripe-Version':'2024-10-28.acacia','Idempotency-Key':'plixfen-refund-'+input.requestId,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({payment_intent:input.paymentId,amount:String(input.amount),'metadata[plixfen_refund]':input.requestId}),signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('refund_requires_review');const r=await response.json();if(r.payment_intent!==input.paymentId||r.amount!==input.amount||!/^re_[A-Za-z0-9_]+$/.test(r.id??'')||!['pending','succeeded','requires_action'].includes(r.status))throw Error('refund_requires_review');return String(r.id);
}

export async function verifyStripeTestRefund(input:{key:string;account:string;paymentId:string;refundId:string;amount:number;requestId:string},fetcher:typeof fetch=fetch){
 if(!/^(sk|rk)_test_/.test(input.key)||!/^acct_[a-zA-Z0-9]+$/.test(input.account)||!/^re_[a-zA-Z0-9_]+$/.test(input.refundId))throw Error('invalid_refund_request');
 const response=await fetcher('https://api.stripe.com/v1/refunds/'+input.refundId,{redirect:'error',headers:{Authorization:'Bearer '+input.key,'Stripe-Account':input.account,'Stripe-Version':'2024-10-28.acacia'},signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('refund_requires_review');const r=await response.json();if(r.id!==input.refundId||r.payment_intent!==input.paymentId||r.amount!==input.amount||r.metadata?.plixfen_refund!==input.requestId||r.status!=='succeeded')throw Error('refund_requires_review');
}

// Finds the refund this request created when the reply to it was lost. Stripe keeps our request id on the refund, so an unrelated refund can never be mistaken for it.
export async function findStripeTestRefund(input:{key:string;account:string;paymentId:string;requestId:string},fetcher:typeof fetch=fetch):Promise<string|null>{
 if(!/^(sk|rk)_test_/.test(input.key)||!/^acct_[a-zA-Z0-9]+$/.test(input.account)||!/^pi_[a-zA-Z0-9_]+$/.test(input.paymentId))throw Error('invalid_refund_request');
 const response=await fetcher('https://api.stripe.com/v1/refunds?payment_intent='+input.paymentId+'&limit=100',{redirect:'error',headers:{Authorization:'Bearer '+input.key,'Stripe-Account':input.account,'Stripe-Version':'2024-10-28.acacia'},signal:AbortSignal.timeout(15000)});
 if(!response.ok)throw Error('refund_requires_review');const r=await response.json();if(!Array.isArray(r.data)||r.has_more!==false)throw Error('refund_requires_review');
 const mine=r.data.find((x:any)=>x?.metadata?.plixfen_refund===input.requestId);if(!mine)return null;if(!/^re_[A-Za-z0-9_]+$/.test(mine.id??''))throw Error('refund_requires_review');return String(mine.id);
}
