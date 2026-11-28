import {pool} from './connection.ts';
import {token,digest} from '../domain/passwords.ts';
import {stripeConnectUrl,exchangeStripeTestCode} from '../domain/stripe-connect.ts';
import {configureStripeTestMerchant} from './payments.ts';
type Actor={organisationId:string;sellerId:string;userId:string};
export async function beginStripeConnect(s:Actor,sessionHash:string,clientId:string,origin:string){
 const raw=token(),url=stripeConnectUrl(clientId,origin,raw);
 const r=await pool.query(`INSERT INTO stripe_connect_states(state_hash,session_hash,organisation_id,seller_id,user_id,expires_at) SELECT $1,w.token_hash,w.organisation_id,w.seller_id,w.user_id,least(w.expires_at,now()+interval '10 minutes') FROM web_sessions w JOIN memberships m USING(organisation_id,seller_id,user_id) WHERE w.token_hash=$2 AND w.organisation_id=$3 AND w.seller_id=$4 AND w.user_id=$5 AND w.expires_at>now() AND m.role IN ('admin','reseller') RETURNING state_hash`,[digest(raw),sessionHash,s.organisationId,s.sellerId,s.userId]);
 if(!r.rowCount)throw Error('invalid_connect_state');return url;
}
export async function finishStripeConnect(s:Actor,sessionHash:string,raw:string,code:string,key:string,fetcher:typeof fetch=fetch){
 if(!/^[a-f0-9]{64}$/.test(raw))throw Error('invalid_connect_state');
 const consumed=await pool.query(`DELETE FROM stripe_connect_states st USING web_sessions w,memberships m WHERE st.state_hash=$1 AND st.session_hash=$2 AND st.organisation_id=$3 AND st.seller_id=$4 AND st.user_id=$5 AND st.expires_at>now() AND w.token_hash=st.session_hash AND w.expires_at>now() AND (w.organisation_id,w.seller_id,w.user_id)=(st.organisation_id,st.seller_id,st.user_id) AND (m.organisation_id,m.seller_id,m.user_id)=(st.organisation_id,st.seller_id,st.user_id) AND m.role IN ('admin','reseller') RETURNING st.state_hash`,[digest(raw),sessionHash,s.organisationId,s.sellerId,s.userId]);
 if(!consumed.rowCount)throw Error('invalid_connect_state');
 const account=await exchangeStripeTestCode(key,code,fetcher);
 return configureStripeTestMerchant(s,account,key,fetcher);
}
