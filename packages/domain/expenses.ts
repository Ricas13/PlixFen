export const categories=['servers','licences','software','marketing','payment_fees','support','other'] as const;
export type Category=typeof categories[number];
export const categoryLabel:Record<Category,string>={servers:'Servers & hosting',licences:'Licences (Plex Pass, Emby Premiere…)',software:'Software & tools',marketing:'Marketing',payment_fees:'Payment fees',support:'Support & staff',other:'Other'};
// "12", "12.5", "1,200.50", "1200.50" -> minor units. Never negative, at most two decimals, never zero, below 1 billion.
export function parseAmount(input:string):number{
 const t=input.trim().replace(/\s/g,'');if(!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(t))throw Error('invalid_amount');
 const [whole,frac='']=t.replace(/,/g,'').split('.');const minor=Number(whole)*100+Number(frac.padEnd(2,'0'));
 if(!Number.isSafeInteger(minor)||minor<=0||minor>100_000_000_000)throw Error('invalid_amount');return minor;
}
export function parseDate(input:string,now=new Date()):string{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(input))throw Error('invalid_date');const d=new Date(input+'T00:00:00Z');
 if(Number.isNaN(d.getTime())||d.toISOString().slice(0,10)!==input)throw Error('invalid_date');
 if(d.getTime()>now.getTime()+86400000||d.getTime()<now.getTime()-3660*86400000)throw Error('invalid_date');return input;
}
export const isCategory=(c:string):c is Category=>(categories as readonly string[]).includes(c);
