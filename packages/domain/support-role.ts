// What support staff may open or send. Default-deny: anything not listed here is refused, so a new page or action is never exposed to them by accident.
const GET_EXACT=new Set(['/','/attention','/customers','/customers/why','/payments','/search','/security']);
// Their own account upkeep and signing out. Nothing that changes a customer, money, settings or other people.
const POST_EXACT=new Set(['/logout','/search']);
const POST_PREFIX=['/security/','/onboarding/'];
export function supportMayGet(path:string):boolean{return GET_EXACT.has(path);}
export function supportMayPost(path:string):boolean{return POST_EXACT.has(path)||POST_PREFIX.some(p=>path.startsWith(p));}
export const SUPPORT_NAV=['/','/attention','/customers','/payments','/security'];
