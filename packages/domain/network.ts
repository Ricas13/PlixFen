// Address classification for outbound connections that a tenant can influence (for example a seller's own SMTP server).
// Anything that is not a public unicast address is refused, so a tenant cannot use PlixFen to probe the internal network or cloud metadata.
export function ipv4Private(ip:string){
 const p=ip.split('.').map(Number);if(p.length!==4||p.some(n=>!Number.isInteger(n)||n<0||n>255))return true;
 const [a,b]=p as [number,number,number,number];
 return a===0||a===10||a===127||(a===100&&b>=64&&b<=127)||(a===169&&b===254)||(a===172&&b>=16&&b<=31)||(a===192&&b===0)||(a===192&&b===168)||(a===198&&(b===18||b===19))||(a===198&&b===51)||(a===203&&b===0)||a>=224;
}
export function ipv6Private(ip:string){
 const x=ip.toLowerCase().replace(/^\[|\]$/g,'');
 if(x==='::'||x==='::1')return true;
 const m=x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);if(m)return ipv4Private(m[1]!);
 const hex=x.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);if(hex){const h=parseInt(hex[1]!,16),l=parseInt(hex[2]!,16);return ipv4Private([h>>8,h&255,l>>8,l&255].join('.'));}
 // Only 2000::/3 is public unicast. Listing the bad ranges instead missed ones such as ::a.b.c.d (IPv4-compatible) and fec0::/10. Inside it, refuse the special blocks: 2001::/23 (Teredo,
 // benchmarking...), documentation, and 2002::/16 (6to4), which wraps an arbitrary IPv4 address.
 const first=parseInt(x.split(':')[0]||'0',16);if(!(first>=0x2000&&first<=0x3fff))return true;
 const second=parseInt(x.split(':')[1]||'0',16);return (first===0x2001&&(second<0x200||second===0xdb8))||first===0x2002||(first===0x3fff&&second<0x1000);
}
export const addressPrivate=(ip:string)=>ip.includes(':')?ipv6Private(ip):ipv4Private(ip);
export type Lookup=(host:string)=>Promise<{address:string;family:number}[]>;
// Resolve once and return the address to connect to, so the check and the connection cannot disagree (DNS rebinding).
export async function resolvePublic(host:string,lookup:Lookup,allowPrivate=false){
 if(!/^[a-z0-9.-]{1,253}$/i.test(host)||host.startsWith('.')||host.endsWith('..'))throw Error('invalid_host');
 if(/^[\d.]+$/.test(host)||host.includes(':'))throw Error('host_must_be_a_name');
 const rows=await lookup(host);if(!rows.length)throw Error('host_not_found');
 if(!allowPrivate&&rows.some(r=>addressPrivate(r.address)))throw Error('host_not_public');
 return rows[0]!.address;
}
