import {randomUUID} from 'node:crypto';
import {pool} from './connection.ts';
import {decryptCredential} from '../domain/media-discovery.ts';
import {paypalToken,type PayPalCredentials} from '../domain/paypal.ts';
import {createdByPlixFen} from '../domain/stripe-checkout.ts';
import {compareRecords,type Internal,type Processor} from '../domain/reconciliation.ts';
type Merchant={organisation_id:string;seller_id:string;id:string;provider:string;external_account_id:string};
async function stripeRecords(key:string,account:string,since:Date,fetcher:typeof fetch){
 if(!/^(sk|rk)_test_/.test(key)||!/^acct_[a-zA-Z0-9]+$/.test(account))throw Error('invalid_reconciliation_config');
 const out:Processor[]=[];let after='';
 for(let page=0;page<50;page++){
  const url='https://api.stripe.com/v1/payment_intents?limit=100&created[gte]='+Math.floor(since.getTime()/1000)+'&expand[]=data.latest_charge&expand[]=data.invoice'+(after?'&starting_after='+after:'');
  const r=await fetcher(url,{redirect:'error',headers:{Authorization:'Bearer '+key,'Stripe-Account':account,'Stripe-Version':'2024-10-28.acacia'},signal:AbortSignal.timeout(20000)});
  if(!r.ok)throw Error('reconciliation_provider_error');const d=await r.json();if(!Array.isArray(d.data))throw Error('reconciliation_provider_error');
  for(const pi of d.data){if(!/^pi_[A-Za-z0-9_]+$/.test(pi.id))throw Error('reconciliation_provider_error');out.push({externalId:pi.id,amountMinor:Number(pi.amount_received??0),currency:String(pi.currency).toUpperCase(),refundedMinor:Number(pi.latest_charge?.amount_refunded??0),succeeded:pi.status==='succeeded',ours:createdByPlixFen(pi)||createdByPlixFen(pi.invoice?.subscription_details)});after=pi.id;}
  if(!d.has_more)return {records:out,complete:true};
 }
 return {records:out,complete:false};
}
// PayPal: the captures we settled are re-read individually (the reporting API is not relied on), so
// internal-only differences are detected but processor-only payments cannot be discovered.
async function paypalRecords(cred:PayPalCredentials,internal:Internal[],fetcher:typeof fetch){
 const token=await paypalToken(cred,fetcher);const out:Processor[]=[];
 for(const x of internal){if(!/^[A-Za-z0-9_-]{1,100}$/.test(x.externalId))continue;
  const r=await fetcher('https://api-m.sandbox.paypal.com/v2/payments/captures/'+x.externalId,{redirect:'error',headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(15000)});
  if(r.status===404)continue;if(!r.ok)throw Error('reconciliation_provider_error');const d=await r.json();
  const m=d.amount?.value;if(typeof m!=='string'||!/^\d{1,12}(\.\d{1,2})?$/.test(m))throw Error('reconciliation_provider_error');const [w,f='']=m.split('.');
  const rf=d.seller_receivable_breakdown?.total_refunded_amount?.value;let refunded=0;if(typeof rf==='string'&&/^\d{1,12}(\.\d{1,2})?$/.test(rf)){const [a,b='']=rf.split('.');refunded=Number(BigInt(a)*100n+BigInt(b.padEnd(2,'0')));}
  out.push({externalId:x.externalId,amountMinor:Number(BigInt(w)*100n+BigInt(f.padEnd(2,'0'))),currency:String(d.amount.currency_code),refundedMinor:refunded,succeeded:d.status==='COMPLETED'||d.status==='PARTIALLY_REFUNDED'||d.status==='REFUNDED'});}
 return {records:out,complete:false};
}
export async function reconcileMerchant(m:Merchant,since:Date,deps:{stripeKey?:string;fetcher?:typeof fetch}={}){
 const fetcher=deps.fetcher??fetch,runId=randomUUID(),scope=[m.organisation_id,m.seller_id];
 await pool.query('INSERT INTO reconciliation_runs(organisation_id,seller_id,id,merchant_id,provider,window_start) VALUES($1,$2,$3,$4,$5,$6)',[...scope,runId,m.id,m.provider,since]);
 try{
  const internalRows=await pool.query('SELECT p.external_payment_id,p.amount_minor,p.currency,coalesce(r.refunded_minor,0) AS refunded FROM payment_transactions p LEFT JOIN payment_refund_totals r ON (r.organisation_id,r.seller_id,r.payment_id)=(p.organisation_id,p.seller_id,p.id) WHERE p.organisation_id=$1 AND p.seller_id=$2 AND p.merchant_id=$3 AND p.settled_at>=$4',[...scope,m.id,since]);
  const internal:Internal[]=internalRows.rows.map(x=>({externalId:x.external_payment_id,amountMinor:Number(x.amount_minor),currency:x.currency,refundedMinor:Number(x.refunded)}));
  let proc:{records:Processor[];complete:boolean};
  if(m.provider==='stripe'){
   // A payment can be started well before it settles (Stripe retries a missed webhook for three days), so look further back than we compare, and recognise by id
   // everything we already know about: older payments, wholesale sales, and payments already listed under "Payments to check".
   proc=await stripeRecords(deps.stripeKey??'',m.external_account_id,new Date(since.getTime()-3*86400000),fetcher);
   const known=new Set((await pool.query(`SELECT external_payment_id AS id FROM payment_transactions WHERE organisation_id=$1 AND seller_id=$2 AND merchant_id=$3 AND external_payment_id=ANY($4) UNION ALL SELECT external_payment_id FROM reseller_funding_purchases WHERE organisation_id=$1 AND merchant_seller_id=$2 AND external_payment_id=ANY($4) UNION ALL SELECT r.external_payment_id FROM reseller_membership_receipts r JOIN reseller_funding_purchases f ON (f.organisation_id,f.seller_id,f.id)=(r.organisation_id,r.seller_id,r.checkout_id) WHERE f.organisation_id=$1 AND f.merchant_seller_id=$2 AND r.external_payment_id=ANY($4) UNION ALL SELECT external_payment_id FROM payment_exceptions WHERE organisation_id=$1 AND seller_id=$2 AND provider='stripe' AND external_payment_id=ANY($4)`,[...scope,m.id,proc.records.map(x=>x.externalId)])).rows.map(x=>x.id as string));
   const compared=new Set(internal.map(x=>x.externalId));proc.records=proc.records.filter(x=>compared.has(x.externalId)||!known.has(x.externalId));}
  else if(m.provider==='paypal'){const row=(await pool.query('SELECT * FROM paypal_sandbox_credentials WHERE organisation_id=$1 AND seller_id=$2 AND merchant_id=$3',[...scope,m.id])).rows[0];if(!row)throw Error('invalid_reconciliation_config');
   proc=await paypalRecords(JSON.parse(decryptCredential(row.credential_box,process.env.AUTH_ENCRYPTION_KEY??'','paypal:'+m.organisation_id+':'+m.seller_id+':'+m.id)),internal,fetcher);}
  else throw Error('invalid_reconciliation_config');
  const findings=compareRecords(internal,proc.records,proc.complete);
  const c=await pool.connect();try{await c.query('BEGIN');
   for(const f of findings)await c.query('INSERT INTO reconciliation_findings(organisation_id,seller_id,id,run_id,merchant_id,kind,external_id,expected_minor,actual_minor,currency,detail) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING',[...scope,randomUUID(),runId,m.id,f.kind,f.externalId,f.expected??null,f.actual??null,f.currency??null,f.detail]);
   await c.query("UPDATE reconciliation_runs SET state='completed',finished_at=now(),internal_count=$4,processor_count=$5,finding_count=$6 WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,runId,internal.length,proc.records.length,findings.length]);
   if(findings.length)await c.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,NULL,'reconciliation.findings',$3)",[m.organisation_id,randomUUID(),JSON.stringify({runId,sellerId:m.seller_id,provider:m.provider,count:findings.length})]);
   await c.query('COMMIT');}catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  return {runId,findings};
 }catch(e){await pool.query("UPDATE reconciliation_runs SET state='failed',finished_at=now() WHERE organisation_id=$1 AND seller_id=$2 AND id=$3",[...scope,runId]);throw e;}
}
export async function reconcileAllMerchants(deps:{stripeKey?:string;fetcher?:typeof fetch}={},hours=72){
 const ms=await pool.query("SELECT m.* FROM merchant_accounts m WHERE m.test_mode AND m.status='verified' AND m.provider IN ('stripe','paypal') AND NOT EXISTS(SELECT 1 FROM reconciliation_runs r WHERE (r.organisation_id,r.seller_id,r.merchant_id)=(m.organisation_id,m.seller_id,m.id) AND r.started_at>now()-interval '12 hours')");
 let n=0;for(const m of ms.rows){if(m.provider==='stripe'&&!deps.stripeKey)continue;if(m.provider==='paypal'&&!(process.env.ENABLE_PAYPAL_SANDBOX==='true'))continue;try{await reconcileMerchant(m,new Date(Date.now()-hours*3600000),deps);n++;}catch{console.warn('Financial reconciliation requires retry');}}return n;
}
export async function openFindings(organisationId:string){return (await pool.query("SELECT id,seller_id,kind,external_id,expected_minor,actual_minor,currency,detail,created_at FROM reconciliation_findings WHERE organisation_id=$1 AND state='open' ORDER BY created_at DESC LIMIT 200",[organisationId])).rows;}
export async function acknowledgeFinding(a:{organisationId:string;userId:string},id:string){
 const ok=await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND user_id=$2 AND role='admin'",[a.organisationId,a.userId]);if(!ok.rowCount)throw Error('forbidden');
 const r=await pool.query("UPDATE reconciliation_findings SET state='acknowledged',acknowledged_by=$3,acknowledged_at=now() WHERE organisation_id=$1 AND id=$2 AND state='open'",[a.organisationId,id,a.userId]);if(!r.rowCount)throw Error('finding_not_found');
 await pool.query("INSERT INTO audit_events(organisation_id,id,actor_id,action,metadata) VALUES($1,$2,$3,'reconciliation.finding_acknowledged',$4)",[a.organisationId,randomUUID(),a.userId,JSON.stringify({id})]);
}
