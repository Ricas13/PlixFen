export function billingPeriod(start:string){if(!/^\d{4}-\d{2}-\d{2}$/.test(start))throw Error('invalid_billing_period');const d=new Date(start+'T00:00:00Z');if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==start)throw Error('invalid_billing_period');const end=new Date(d);end.setUTCDate(1);end.setUTCMonth(end.getUTCMonth()+1);return {start,end:end.toISOString().slice(0,10),days:Math.round((end.getTime()-d.getTime())/86400000)};}
export function platformBill(counts:readonly number[],base:bigint,perCustomer:bigint,basis:'peak'|'daily_average'){
 if(!counts.length||counts.length>31||counts.some(n=>!Number.isSafeInteger(n)||n<0)||base<0n||perCustomer<0n||!['peak','daily_average'].includes(basis))throw Error('invalid_billing_usage');
 const sum=counts.reduce((n,x)=>n+BigInt(x),0n),peak=Math.max(...counts),days=BigInt(counts.length);
 const variable=basis==='peak'?perCustomer*BigInt(peak):(2n*perCustomer*sum+days)/(2n*days);
 return {sum,peak,days:counts.length,total:base+variable};
}
