import {randomUUID} from 'node:crypto';import {pool} from './connection.ts';import {createStandardTestAccount,stripeAccountLink,verifyNewStandardTestAccount} from '../domain/stripe-onboarding.ts';import {configureStripeTestMerchant} from './payments.ts';
type Scope={organisationId:string;sellerId:string;userId:string};
async function permitted(a:Scope){if(process.env.ENABLE_STRIPE_TEST_CHECKOUT!=='true'||!(await pool.query("SELECT 1 FROM memberships WHERE organisation_id=$1 AND seller_id=$2 AND user_id=$3 AND role IN ('admin','reseller')",[a.organisationId,a.sellerId,a.userId])).rowCount)throw Error('forbidden');}
export async function beginNewStripeOnboarding(a:Scope,config:{key:string;publicOrigin:string},fetcher:typeof fetch=fetch){
 await permitted(a);const args=[a.organisationId,a.sellerId];
 if((await pool.query("SELECT 1 FROM merchant_accounts WHERE organisation_id=$1 AND seller_id=$2 AND provider='stripe' AND test_mode AND status='verified'",args)).rowCount)throw Error('merchant_conflict');
 await pool.query('INSERT INTO stripe_test_onboarding(organisation_id,seller_id,request_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[...args,randomUUID()]);
 const r=(await pool.query('SELECT *,started_at>now()-interval \'20 hours\' AS can_create FROM stripe_test_onboarding WHERE organisation_id=$1 AND seller_id=$2',args)).rows[0];
 if(!r||r.completed_at)throw Error('merchant_conflict');let account=r.external_account_id;
 if(!account){if(!r.can_create)throw Error('onboarding_requires_review');account=await createStandardTestAccount(config.key,r.request_id,fetcher);const saved=await pool.query('UPDATE stripe_test_onboarding SET external_account_id=$3 WHERE organisation_id=$1 AND seller_id=$2 AND completed_at IS NULL AND (external_account_id IS NULL OR external_account_id=$3)',[...args,account]);if(!saved.rowCount)throw Error('merchant_conflict');}
 return stripeAccountLink(config.key,account,config.publicOrigin,fetcher);
}
export async function confirmNewStripeOnboarding(a:Scope,key:string,fetcher:typeof fetch=fetch){
 await permitted(a);const args=[a.organisationId,a.sellerId],r=(await pool.query('SELECT external_account_id FROM stripe_test_onboarding WHERE organisation_id=$1 AND seller_id=$2',args)).rows[0];if(!r?.external_account_id)throw Error('stripe_onboarding_incomplete');
 await verifyNewStandardTestAccount(key,r.external_account_id,fetcher);const id=await configureStripeTestMerchant(a,r.external_account_id,key,fetcher);await pool.query('UPDATE stripe_test_onboarding SET completed_at=coalesce(completed_at,now()) WHERE organisation_id=$1 AND seller_id=$2',[...args]);return id;
}
