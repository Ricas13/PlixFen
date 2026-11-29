// Seller branding is constrained so it can never break the shared design system:
// a validated accent colour with sufficient contrast against white button text,
// a short display name and an https-only logo URL without credentials.
export type Branding={displayName:string;accent:string;logoUrl:string|null};
export const defaultBranding:Branding={displayName:'PlixFen',accent:'#0866e8',logoUrl:null};
function luminance(hex:string){const c=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255).map(v=>v<=0.03928?v/12.92:((v+0.055)/1.055)**2.4);return 0.2126*c[0]!+0.7152*c[1]!+0.0722*c[2]!;}
export function contrastWithWhite(hex:string){return 1.05/(luminance(hex)+0.05);}
export function validateBranding(input:{displayName:string;accent:string;logoUrl?:string}):Branding{
 const displayName=input.displayName.trim(),accent=input.accent.trim().toLowerCase(),logo=(input.logoUrl??'').trim();
 if(!displayName||displayName.length>60||/[\u0000-\u001f<>]/.test(displayName))throw Error('invalid_branding');
 if(!/^#[0-9a-f]{6}$/.test(accent)||contrastWithWhite(accent)<4.5)throw Error('invalid_branding');
 let logoUrl:string|null=null;
 if(logo){let u:URL;try{u=new URL(logo);}catch{throw Error('invalid_branding');}if(u.protocol!=='https:'||u.username||u.password||logo.length>500||/[\s"'<>]/.test(logo))throw Error('invalid_branding');logoUrl=u.toString();}
 return {displayName,accent,logoUrl};
}
