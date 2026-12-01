import {pool,withSystem} from './connection.ts';
// Fixed-window counters shared through the database, so every node sees the same totals. Keys are caller-prefixed (login:/reg:/reset:).
export async function hit(key:string,windowSeconds:number):Promise<number>{
 const r=await withSystem(()=>pool.query("INSERT INTO rate_limits(key,count,until) VALUES($1,1,now()+make_interval(secs=>$2)) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN rate_limits.until<=now() THEN 1 ELSE rate_limits.count+1 END,until=CASE WHEN rate_limits.until<=now() THEN now()+make_interval(secs=>$2) ELSE rate_limits.until END RETURNING count",[key.slice(0,120),windowSeconds]));
 return Number(r.rows[0].count);
}
export async function count(key:string):Promise<number>{const r=await withSystem(()=>pool.query('SELECT count FROM rate_limits WHERE key=$1 AND until>now()',[key.slice(0,120)]));return r.rows[0]?Number(r.rows[0].count):0;}
export async function prune(){await withSystem(()=>pool.query('DELETE FROM rate_limits WHERE until<=now()'));}
// Gives one attempt back (used when a reserved login attempt turned out to be a success, so only failures count against the limit).
export async function release(key:string):Promise<void>{await withSystem(()=>pool.query('UPDATE rate_limits SET count=greatest(count-1,0) WHERE key=$1 AND until>now()',[key.slice(0,120)]));}
