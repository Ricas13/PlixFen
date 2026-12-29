import {pool} from './connection.ts';
import {rankItems,plural,type Item} from '../domain/attention.ts';
// Counts what needs a person, for the signed-in seller only (organisation isolation by RLS, seller by the filters below). Admins also see workspace-level items.
export async function attentionItems(a:{organisationId:string;sellerId:string;role:'admin'|'reseller'}):Promise<Item[]>{
 const p=[a.organisationId,a.sellerId];const n=async(sql:string,args:unknown[]=p)=>Number((await pool.query(sql,args)).rows[0]?.n??0);const out:Item[]=[];
 const add=(key:string,severity:Item['severity'],count:number,title:(c:number)=>string,detail:string,href:string)=>out.push({key,severity,count,title:title(count),detail,href});
 const jobs=await n("SELECT count(*)::int AS n FROM provider_jobs WHERE organisation_id=$1 AND seller_id=$2 AND state='failed'");
 add('failed_jobs','critical',jobs,c=>plural(c,'account setup')+' failed','The media server did not accept a customer account change. Retry it or check the server.',a.role==='admin'?'/operations':'/customers');
 const stuck=await n("SELECT count(*)::int AS n FROM provider_jobs WHERE organisation_id=$1 AND seller_id=$2 AND state='queued' AND available_at<now()-interval '15 minutes'");
 add('stuck_jobs','warning',stuck,c=>plural(c,'change')+' waiting too long','Queued changes are not being picked up. The background worker may be stopped.',a.role==='admin'?'/operations':'/customers');
 const repair=await n("SELECT count(*)::int AS n FROM payment_exceptions WHERE organisation_id=$1 AND seller_id=$2 AND state='open'");
 add('payment_repairs','warning',repair,c=>plural(c,'payment')+' to check','These payments were accepted so customers were not kept waiting, but something looked unusual (amount, timing or no matching customer). Review them under Payments.','/payments');
 const disputes=await n("SELECT count(*)::int AS n FROM payment_disputes WHERE organisation_id=$1 AND seller_id=$2 AND state IN ('open','under_review')");
 add('disputes','critical',disputes,c=>plural(c,'payment dispute')+' open','A customer disputed a payment with their bank. Respond with evidence in Stripe or PayPal before the deadline, or the money is lost.','/payments');
 const reports=await n("SELECT count(*)::int AS n FROM problem_reports WHERE organisation_id=$1 AND seller_id=$2 AND state='open'");
 add('problem_reports','warning',reports,c=>plural(c,'customer problem')+' to answer','Customers wrote to say something is wrong and are waiting for a reply.','/reports');
 const refs=await n("SELECT count(*)::int AS n FROM referrals WHERE organisation_id=$1 AND seller_id=$2 AND state='review'");
 add('referrals','info',refs,c=>plural(c,'friend referral')+' to check','Both people signed in from the same internet connection. Approve or refuse the free days.','/referrals');
 const refunds=await n("SELECT count(*)::int AS n FROM retail_refund_requests WHERE organisation_id=$1 AND seller_id=$2 AND state='needs_review'");
 add('refunds_review','critical',refunds,c=>plural(c,'refund')+' need checking','A refund could not be confirmed with the payment processor. Check it before telling the customer.','/payments');
 const expiring=await n("SELECT count(*)::int AS n FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND state='paid' AND NOT cancel_at_period_end AND period_end>now() AND period_end<now()+interval '7 days'");
 add('expiring','info',expiring,c=>plural(c,'plan')+' ending within 7 days','These renew soon. Customers who pay by hand may need a reminder.','/customers');
 const abandoned=await n("SELECT count(*)::int AS n FROM commercial_subscriptions WHERE organisation_id=$1 AND seller_id=$2 AND state='pending_payment' AND period_start<now()-interval '1 day' AND period_end>now()");
 add('abandoned','info',abandoned,c=>plural(c,'checkout')+' never paid','Customers started a purchase and did not finish it.','/customers');
 const dom=await n("SELECT count(*)::int AS n FROM custom_domains WHERE organisation_id=$1 AND seller_id=$2 AND state='failed'");
 add('domains','warning',dom,c=>plural(c,'domain')+' stopped working','The DNS record is missing or changed. Open Domains to see what to fix.','/domains');
 const mail=await n("SELECT count(*)::int AS n FROM seller_smtp WHERE organisation_id=$1 AND seller_id=$2 AND enabled AND last_error IS NOT NULL");
 add('smtp','warning',mail,()=>'Your email server is failing','Customer emails are not leaving. Test the connection in Email settings.','/email');
 if(a.role==='admin'){
  const rec=await n("SELECT count(*)::int AS n FROM reconciliation_findings WHERE organisation_id=$1 AND state='open'",[a.organisationId]);
  add('reconciliation','warning',rec,c=>plural(c,'payment difference')+' to review','What the processor reports does not match our records.','/reconciliation');
  const wr=await n("SELECT count(*)::int AS n FROM wholesale_refund_cases WHERE organisation_id=$1 AND state='open'",[a.organisationId]);
  add('wholesale_refunds','warning',wr,c=>plural(c,'reseller refund case')+' waiting','A reseller refund needs a decision.','/refund-cases');
  const srv=await n("SELECT count(*)::int AS n FROM media_servers WHERE organisation_id=$1 AND (last_discovery_at IS NULL OR last_discovery_at<now()-interval '1 day' OR (last_discovery_attempt_at IS NOT NULL AND last_discovery_attempt_at>last_discovery_at+interval '1 hour'))",[a.organisationId]);
  add('servers','warning',srv,c=>plural(c,'server')+' not responding','We could not refresh these media servers recently. Check they are online and the key still works.','/servers');
  const sus=await n("SELECT count(*)::int AS n FROM reseller_agreements WHERE organisation_id=$1 AND status='suspended'",[a.organisationId]);
  add('resellers_paused','info',sus,c=>plural(c,'reseller')+' paused','Their customers keep access but they cannot sell until you resume them.','/resellers');
 }
 const share=(await import('./sharing.ts').then(m=>m.possibleSharing(a.organisationId,a.sellerId,50))).length;
 add('sharing','info',share,c=>plural(c,'customer')+' may be sharing a login','Each signed in to the portal from many different network addresses today. It is only a hint (phones and VPNs do this too): open the customer to look.','/customers?sharing=1');
 const noTerms=a.role==='admin'?await n("SELECT CASE WHEN EXISTS(SELECT 1 FROM seller_branding WHERE organisation_id=$1 AND seller_id=$2 AND (terms_url IS NOT NULL OR privacy_url IS NOT NULL)) THEN 0 ELSE 1 END AS n"):0;
 add('terms_missing','info',noTerms,()=>'No terms or privacy policy link','Customers are not asked to agree to anything when they sign up. Add your links under Storefront.','/storefront');
 const noPay=a.role==='admin'?await n("SELECT CASE WHEN EXISTS(SELECT 1 FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND status='verified') THEN 0 ELSE 1 END AS n"):0;
 add('no_payments','info',noPay,()=>'No payment account connected','Connect Stripe or PayPal so customers can pay you.','/payments');
 return rankItems(out);
}
