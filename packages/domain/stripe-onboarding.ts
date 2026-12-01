const accountId=(v:unknown):v is string=>typeof v==='string'&&/^acct_[A-Za-z0-9]+$/.test(v);
async function api(key:string,path:string,fetcher:typeof fetch,body?:URLSearchParams,idempotency?:string){
 if(!/^(sk|rk)_test_/.test(key))throw Error('invalid_test_merchant');
 const headers:Record<string,string>={Authorization:'Bearer '+key,'Stripe-Version':'2024-10-28.acacia'};if(body)headers['Content-Type']='application/x-www-form-urlencoded';if(idempotency)headers['Idempotency-Key']=idempotency;
 const res=await fetcher('https://api.stripe.com/v1'+path,{method:body?'POST':'GET',headers,body,redirect:'error',signal:AbortSignal.timeout(15000)});if(!res.ok)throw Error('stripe_onboarding_failed');return res.json();
}
export async function createStandardTestAccount(key:string,id:string,fetcher:typeof fetch=fetch){
 const r=await api(key,'/accounts',fetcher,new URLSearchParams({type:'standard'}),'plixfen-onboard-'+id);if(!accountId(r.id)||r.type!=='standard')throw Error('stripe_onboarding_failed');return r.id;
}
export async function stripeAccountLink(key:string,account:string,origin:string,fetcher:typeof fetch=fetch){
 const u=new URL(origin);if(!accountId(account)||u.username||u.password||u.pathname!=='/'||u.search||u.hash||(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))))throw Error('invalid_public_origin');
 const result=await api(key,'/account_links',fetcher,new URLSearchParams({account,type:'account_onboarding',return_url:u.origin+'/payments/onboard-return',refresh_url:u.origin+'/payments/onboard-return'}));
 const url=new URL(result.url??'');if(url.origin!=='https://connect.stripe.com'||url.username||url.password||!url.pathname.startsWith('/setup/'))throw Error('stripe_onboarding_failed');return url.toString();
}
export async function verifyNewStandardTestAccount(key:string,account:string,fetcher:typeof fetch=fetch){if(!accountId(account))throw Error('invalid_test_merchant');const r=await api(key,'/accounts/'+account,fetcher);if(r.id!==account||r.type!=='standard'||r.details_submitted!==true||r.charges_enabled!==true)throw Error('stripe_onboarding_incomplete');}
