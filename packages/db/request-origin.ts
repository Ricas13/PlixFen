import {AsyncLocalStorage} from 'node:async_hooks';
// The origin the current request arrived on. On a seller's custom domain this is that domain, so checkout return URLs and
// emailed links bring the customer back to the host where their session cookie lives. Webhooks and provider registrations
// always use the canonical PUBLIC_ORIGIN.
export type RequestOrigin={origin:string;sellerId:string;organisationId:string};
export const originStore=new AsyncLocalStorage<RequestOrigin|undefined>();
export const canonicalOrigin=()=>process.env.PUBLIC_ORIGIN??'';
export const returnOrigin=()=>originStore.getStore()?.origin??canonicalOrigin();
export const currentCustomDomain=()=>originStore.getStore();
// Links that carry an authentication or identity secret (e-mail verification, activation, reset, unsubscribe) must lead to the platform itself, never to a seller's
// custom domain: the seller controls that host. With no canonical origin configured they are refused on a custom domain and relative otherwise (local development).
export function platformLink(path:string){
 const base=canonicalOrigin().replace(/\/$/,'');
 if(!base&&originStore.getStore())throw Error('platform_origin_required');
 return base+path;
}
