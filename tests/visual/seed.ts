import {randomUUID} from 'node:crypto';
import {pool,migrate,withSystem} from '../../packages/db/connection.ts';
// Seeds a published multi-provider storefront for visual/browser testing. Prints the seller id.
await migrate();
const org=randomUUID(),seller=randomUUID();
await withSystem(async()=>{
 await pool.query('INSERT INTO organisations VALUES($1,$2)',[org,'Visual Demo']);
 await pool.query("INSERT INTO sellers VALUES($1,$2,'admin')",[org,seller]);
 const groups:Record<string,string>={};
 for(const n of ['Movies','TV Shows','4K Movies','Anime']){groups[n]=randomUUID();await pool.query('INSERT INTO library_groups VALUES($1,$2,$3)',[org,groups[n],n]);}
 const servers=[['jellyfin','Los Angeles, US'],['jellyfin','Dubai, UAE'],['plex','Frankfurt, DE'],['emby','Amsterdam, NL'],['silo','London, UK']] as const;
 const ids:Record<string,string[]>={};
 for(const [provider,location] of servers){
  const id=randomUUID();(ids[provider]??=[]).push(id);
  await pool.query("INSERT INTO media_servers(organisation_id,id,provider,location,available,stream_limit_verified,last_discovery_at) VALUES($1,$2,$3,$4,true,true,now())",[org,id,provider,location]);
  for(const [n,g] of Object.entries(groups)){const ext=n+id;await pool.query('INSERT INTO discovered_libraries VALUES($1,$2,$3,$4,true)',[org,id,ext,n]);await pool.query('INSERT INTO library_mappings VALUES($1,$2,$3,$4)',[org,id,g,ext]);}
 }
 const plans=[['jellyfin','Essential',400,30,2,'recurring',['Movies','TV Shows']],['jellyfin','Premium',600,30,3,'recurring',['Movies','TV Shows','4K Movies']],['jellyfin','Family Annual',9600,365,4,'one_time',['Movies','TV Shows','4K Movies','Anime']],['silo','Silo Standard',500,30,2,'recurring',['Movies','TV Shows']],['plex','Plex Plus',700,30,2,'one_time',['Movies','TV Shows','4K Movies']]] as const;
 for(const [provider,name,price,days,streams,billing,libs] of plans){
  const plan=randomUUID(),version=randomUUID();
  await pool.query('INSERT INTO plans VALUES($1,$2,$3,false)',[org,seller,plan]);
  await pool.query("INSERT INTO plan_versions(organisation_id,seller_id,plan_id,id,version,name,provider,price_minor,currency,duration_days,streams,billing) VALUES($1,$2,$3,$4,1,$5,$6,$7,'GBP',$8,$9,$10)",[org,seller,plan,version,name,provider,price,days,streams,billing]);
  for(const s of ids[provider]!)await pool.query('INSERT INTO plan_servers VALUES($1,$2,$3,$4,$5)',[org,seller,version,s,provider]);
  for(const l of libs)await pool.query('INSERT INTO plan_libraries VALUES($1,$2,$3,$4)',[org,seller,version,groups[l]]);
  await pool.query('UPDATE plan_versions SET published_at=now() WHERE organisation_id=$1 AND id=$2',[org,version]);
 }
});
console.log(seller);await pool.end();
