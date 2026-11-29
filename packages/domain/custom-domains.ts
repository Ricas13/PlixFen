// Custom domain validation and DNS ownership/routing verification. The resolver is injected so it can be tested offline.
export type Resolver={resolveTxt(name:string):Promise<string[][]>;resolveCname(name:string):Promise<string[]>;resolve4(name:string):Promise<string[]>;resolve6(name:string):Promise<string[]>};
export const MAX_DOMAINS_PER_SELLER=3;
const label=/^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
export const challengeName=(host:string)=>'_plixfen-challenge.'+host;
// Returns the normalised hostname or throws. The platform's own host and everything beneath it are refused so a seller can
// never claim a name that the platform itself serves; IP literals, single labels and reserved suffixes are refused too.
export function validateHostname(raw:string,platformHost?:string){
 const h=raw.trim().toLowerCase().replace(/\.$/,'');
 if(!h||h.length>253||!h.includes('.'))throw Error('invalid_domain');
 const parts=h.split('.');if(parts.some(p=>!label.test(p)))throw Error('invalid_domain');
 const tld=parts[parts.length-1]!;if(!/^([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(tld))throw Error('invalid_domain');
 if(/\.(local|localhost|internal|invalid|example|home\.arpa|onion)$/.test(h)||h==='localhost')throw Error('invalid_domain');
 const p=platformHost?.toLowerCase();if(p&&(h===p||h.endsWith('.'+p)))throw Error('domain_reserved');
 return h;
}
export const newToken=(bytes:Uint8Array)=>'plixfen-verify='+Buffer.from(bytes).toString('hex');
const norm=(x:string)=>x.toLowerCase().replace(/\.$/,'');
export type DnsResult={txt:boolean;routed:boolean;detail:string};
export async function checkDns(host:string,token:string,r:Resolver,cfg:{target?:string;ips?:readonly string[]}):Promise<DnsResult>{
 if(!cfg.target&&!(cfg.ips&&cfg.ips.length))throw Error('custom_domains_not_configured');
 const safe=async<T>(p:Promise<T[]>):Promise<T[]>=>{try{return await p;}catch{return [];}};
 const txt=(await safe(r.resolveTxt(challengeName(host)))).some(chunks=>chunks.join('')===token);
 let routed=false,how='no matching record';
 if(cfg.target){const c=(await safe(r.resolveCname(host))).map(norm);if(c.includes(norm(cfg.target))){routed=true;how='CNAME';}}
 if(!routed&&cfg.ips?.length){const a=[...await safe(r.resolve4(host)),...await safe(r.resolve6(host))].map(norm);const want=cfg.ips.map(norm);if(a.length>0&&a.every(x=>want.includes(x))){routed=true;how='A/AAAA';}}
 return {txt,routed,detail:(txt?'TXT ok':'TXT missing')+', '+(routed?'routing ok ('+how+')':'routing missing')};
}
export const hostOnly=(header:string|undefined)=>{const h=(header??'').toLowerCase().trim();if(!h||h.length>260||/[\s/@\\]/.test(h))return '';return h.startsWith('[')?h:h.replace(/:\d+$/,'');};
