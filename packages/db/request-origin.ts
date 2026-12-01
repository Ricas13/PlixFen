import {AsyncLocalStorage} from 'node:async_hooks';
// The origin the current request arrived on. On a seller's custom domain this is that domain, so checkout return URLs and
// emailed links bring the customer back to the host where their session cookie lives. Webhooks and provider registrations
// always use the canonical PUBLIC_ORIGIN.
export type RequestOrigin={origin:string;sellerId:string;organisationId:string};
export const originStore=new AsyncLocalStorage<RequestOrigin|undefined>();
export const canonicalOrigin=()=>process.env.PUBLIC_ORIGIN??'';
export const returnOrigin=()=>originStore.getStore()?.origin??canonicalOrigin();
export const currentCustomDomain=()=>originStore.getStore();
