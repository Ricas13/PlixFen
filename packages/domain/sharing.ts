// Possible account sharing, from portal sign-ins only (PlixFen does not see playback). Many different network addresses in a day is a HINT: phones, VPNs and
// travel all change addresses, so this is a prompt to look, never proof.
export const DEFAULT_THRESHOLD=5;
export const threshold=(raw:string|undefined)=>{const n=Number(raw);return Number.isInteger(n)&&n>=2&&n<=50?n:DEFAULT_THRESHOLD;};
export const sharingNote=(addresses:number,t:number)=>addresses>=t?'Signed in to the portal from '+addresses+' different network addresses in the last 24 hours. That can mean the login is shared, but phones, VPNs and travel do the same, so check before acting.':null;
