export function stripeConnectUrl(clientId:string,origin:string,state:string){
 if(!/^ca_[A-Za-z0-9]+$/.test(clientId)||!/^[a-f0-9]{64}$/.test(state))throw Error('invalid_connect_config');
 const u=new URL(origin);if(u.username||u.password||u.pathname!=='/'||u.search||u.hash||(u.protocol!=='https:'&&!(u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))))throw Error('invalid_connect_config');
 const url=new URL('https://connect.stripe.com/oauth/authorize');url.search=new URLSearchParams({response_type:'code',client_id:clientId,scope:'read_write',redirect_uri:u.origin+'/payments/connect-return',state}).toString();return url.toString();
}
export async function exchangeStripeTestCode(key:string,code:string,fetcher:typeof fetch=fetch){
 if(!/^(sk|rk)_test_/.test(key)||!/^ac_[A-Za-z0-9_]{1,500}$/.test(code))throw Error('invalid_connect_config');
 const r=await fetcher('https://connect.stripe.com/oauth/token',{method:'POST',redirect:'error',headers:{Authorization:'Basic '+Buffer.from(key+':').toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,grant_type:'authorization_code'}),signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error('stripe_authorization_failed');const data=await r.json();
 if(data.livemode!==false||data.scope!=='read_write'||typeof data.stripe_user_id!=='string'||!/^acct_[A-Za-z0-9]+$/.test(data.stripe_user_id))throw Error('stripe_authorization_failed');
 return data.stripe_user_id as string;
}
