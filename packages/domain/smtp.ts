import {resolvePublic,type Lookup} from './network.ts';
// A seller's own outgoing mail server. Always encrypted (implicit TLS on 465, mandatory STARTTLS on 587/2525), always a hostname that
// resolves to public addresses only, always with credentials. Server replies are never shown to the seller: only a short fixed code.
export type SmtpInput={host:string;port:number;username:string;password:string;fromAddress:string;fromName:string;replyTo?:string};
const emailRe=/^[^\s@<>"',;:()\[\]\\]{1,64}@[a-z0-9.-]{1,253}\.[a-z]{2,63}$/i;
export const emailValid=(x:string)=>emailRe.test(x)&&x.length<=254;
const clean=(x:string,max:number)=>x.replace(/[\u0000-\u001f\u007f"<>]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
export function validateSmtp(i:SmtpInput){
 const host=i.host.trim().toLowerCase();if(!/^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/.test(host)||!host.includes('.')||/^[\d.]+$/.test(host))throw Error('invalid_smtp_host');
 if(![465,587,2525].includes(i.port))throw Error('invalid_smtp_port');
 const username=i.username.trim();if(!username||username.length>200||/[\r\n\0]/.test(username))throw Error('invalid_smtp_credentials');
 if(i.password.length>0&&(i.password.length>500||/[\r\n\0]/.test(i.password)))throw Error('invalid_smtp_credentials');
 const from=i.fromAddress.trim();if(!emailValid(from))throw Error('invalid_from_address');
 const replyTo=i.replyTo?.trim()||undefined;if(replyTo&&!emailValid(replyTo))throw Error('invalid_reply_to');
 return {host,port:i.port,username,fromAddress:from,fromName:clean(i.fromName,80),replyTo};
}
export const formatFrom=(name:string,address:string)=>name?'"'+name.replace(/"/g,'')+'" <'+address+'>':address;
export type TransportConfig={host:string;port:number;username:string;password:string;fromName:string;fromAddress:string;replyTo?:string};
// Builds the nodemailer options with the connection pinned to the vetted address (TLS still validates the real host name).
export async function transportOptions(c:TransportConfig,lookup:Lookup,allowPrivate=false){
 const address=await resolvePublic(c.host,lookup,allowPrivate);
 return {host:address,port:c.port,secure:c.port===465,requireTLS:c.port!==465,auth:{user:c.username,pass:c.password},tls:{servername:c.host,minVersion:'TLSv1.2' as const,rejectUnauthorized:true},connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000,disableFileAccess:true,disableUrlAccess:true};
}
// Short, fixed explanations; the remote server's own text is never passed on.
export function smtpErrorCode(e:unknown){
 const x=e as {code?:string;responseCode?:number;message?:string};const m=x?.message??'';
 if(['host_not_public','host_not_found','invalid_host','host_must_be_a_name'].includes(m))return m;
 if(x?.code==='EAUTH'||x?.responseCode===535||x?.responseCode===534)return 'authentication_failed';
 if(['ETIMEDOUT','ESOCKET','ECONNECTION','ECONNREFUSED','EDNS','ENOTFOUND'].includes(x?.code??''))return 'cannot_connect';
 if(/certificate|self.signed|TLS|SSL|STARTTLS/i.test(m))return 'tls_failed';
 if(x?.responseCode&&x.responseCode>=550)return 'sender_or_recipient_rejected';
 return 'send_failed';
}
export const smtpErrorText:Record<string,string>={host_not_public:'That address points to a private or internal network, which is not allowed.',host_not_found:'The server name could not be found.',invalid_host:'That is not a valid server name.',host_must_be_a_name:'Use the server name, not an IP address.',authentication_failed:'The server rejected the username or password.',cannot_connect:'Could not connect to the server. Check the name and port.',tls_failed:'The server did not offer a trusted encrypted connection.',sender_or_recipient_rejected:'The server refused the sender or recipient address.',send_failed:'The test email could not be sent.'};
