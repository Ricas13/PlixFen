// A client that vanishes mid-request must never crash the server (a null socket in the response "finish" handler once did).
import assert from 'node:assert/strict';
import net from 'node:net';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import pg from 'pg';
const db=new pg.Pool({max:1}),q=(s,a=[])=>db.query(s,a),R=()=>randomUUID(),base='127.0.0.1';
const o=R(),s=R(),u=R(),raw=randomBytes(32).toString('hex');
await q('INSERT INTO organisations VALUES($1,$2)',[o,'Dc']);await q("INSERT INTO sellers VALUES($1,$2,'admin')",[o,s]);await q('INSERT INTO users(id,email) VALUES($1,$2)',[u,u+'@dc.test']);await q("INSERT INTO memberships VALUES($1,$2,$3,'admin')",[o,s,u]);
await q("INSERT INTO web_sessions VALUES($1,$2,$3,$4,$5,now()+interval '1 hour')",[createHash('sha256').update(raw).digest('hex'),randomBytes(32).toString('hex'),o,s,u]);
const health=async()=>(await fetch('http://127.0.0.1:3000/health')).status;
try{
 assert.equal(await health(),200);
 // Fast authenticated requests with Connection: close: the client often closes the socket before the server's response "finish" event fires,
 // which is exactly when req.socket is already null. Also abrupt RST/half-close variants.
 const hit=(path,mode)=>new Promise(res=>{const sock=net.connect(3000,base,()=>{sock.write('GET '+path+' HTTP/1.1\r\nHost: 127.0.0.1:3000\r\nCookie: plixfen_session='+raw+'\r\nConnection: close\r\n\r\n');});
  sock.on('data',()=>{if(mode===0)sock.destroy();else if(mode===1)sock.resetAndDestroy();});sock.on('close',()=>res());sock.on('error',()=>res());setTimeout(()=>{sock.destroy();res();},4000);});
 const paths=['/','/plans','/growth','/streams','/exports','/security','/customers','/servers'];
 for(let round=0;round<30;round++)await Promise.all(Array.from({length:20},(_,i)=>hit(paths[(round+i)%paths.length],i%3)));
 // Oversized form bodies (over the 16 KB cap): the server abandons the connection; that path once crashed the process through the same null socket.
 for(let i=0;i<5;i++){await new Promise(res=>{const body='csrf=x&name='+'a'.repeat(200000);const sock=net.connect(3000,base,()=>{sock.write('POST /plans HTTP/1.1\r\nHost: 127.0.0.1:3000\r\nCookie: plixfen_session='+raw+'\r\nOrigin: http://127.0.0.1:3000\r\nContent-Type: application/x-www-form-urlencoded\r\nContent-Length: '+body.length+'\r\nConnection: close\r\n\r\n'+body);});sock.on('data',()=>{});sock.on('close',()=>res());sock.on('error',()=>res());setTimeout(()=>{sock.destroy();res();},4000);});}
 await new Promise(r=>setTimeout(r,800));
 assert.equal(await health(),200,'server still answering after abrupt client disconnects');
 console.log('Abrupt client disconnects do not crash the server');
}finally{await q('DELETE FROM web_sessions WHERE organisation_id=$1',[o]);await db.end();}
