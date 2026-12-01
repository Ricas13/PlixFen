export type Channel={kind:'discord';webhook:string}|{kind:'telegram';token:string;chatId:string};
export function parseChannel(kind:string,secret:string,chatId:string):Channel{
 if(kind==='discord'){const url=new URL(secret);if(url.origin!=='https://discord.com'||url.username||url.password||url.search||url.hash||!/^\/api\/webhooks\/\d{10,25}\/[A-Za-z0-9_-]{20,200}$/.test(url.pathname))throw Error('invalid_notification_channel');return {kind,webhook:url.toString()};}
 if(kind==='telegram'&&/^\d{5,15}:[A-Za-z0-9_-]{20,100}$/.test(secret)&&/^-?\d{1,20}$/.test(chatId))return {kind,token:secret,chatId};
 throw Error('invalid_notification_channel');
}
export async function deliverChannel(c:Channel,message:string,fetcher:typeof fetch=fetch){
 if(!message||message.length>1500)throw Error('invalid_notification_message');const config=c.kind==='discord'?parseChannel('discord',c.webhook,''):parseChannel('telegram',c.token,c.chatId);
 const url=config.kind==='discord'?config.webhook:'https://api.telegram.org/bot'+config.token+'/sendMessage';
 const body=config.kind==='discord'?{content:message,allowed_mentions:{parse:[]}}:{chat_id:config.chatId,text:message,disable_web_page_preview:true};
 const response=await fetcher(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('notification_delivery_unconfirmed');if(config.kind==='telegram'&&(await response.json()).ok!==true)throw Error('notification_delivery_unconfirmed');
}
