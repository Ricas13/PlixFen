// Terms of service / privacy policy links: https only, no credentials, short. Both optional; when either is set, new customers must agree.
export function parseLegalUrl(input:string|null|undefined):string|null{
 const t=(input??'').trim();if(!t)return null;if(t.length>300||/[\s"'<>]/.test(t))throw Error('invalid_terms');
 let u:URL;try{u=new URL(t);}catch{throw Error('invalid_terms');}if(u.protocol!=='https:'||u.username||u.password)throw Error('invalid_terms');return u.toString();
}
export type Terms={termsUrl:string|null;privacyUrl:string|null;version:number};
export const hasTerms=(t:Terms)=>Boolean(t.termsUrl||t.privacyUrl);
// A customer needs to (re)accept when terms exist and they have not accepted the current version.
export const needsAcceptance=(t:Terms,acceptedVersion:number|null)=>hasTerms(t)&&(acceptedVersion??0)<t.version;
