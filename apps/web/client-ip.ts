// Client address for throttling. Only when TRUSTED_PROXY_HOPS (the number of reverse proxies you control
// in front of the app) is set do we read X-Forwarded-For, and then only the entry that many hops from the
// right, so a client cannot spoof its address by sending its own header.
export function clientAddress(socketAddress:string|undefined,forwardedFor:string|string[]|undefined,hops=Number(process.env.TRUSTED_PROXY_HOPS??0)){
 const fallback=socketAddress??'unknown';
 if(!Number.isInteger(hops)||hops<1||hops>5||!forwardedFor)return fallback;
 const parts=(Array.isArray(forwardedFor)?forwardedFor.join(','):forwardedFor).split(',').map(x=>x.trim()).filter(Boolean);
 const candidate=parts[parts.length-hops];
 return candidate&&/^[0-9a-fA-F:.]{3,45}$/.test(candidate)?candidate:fallback;
}
