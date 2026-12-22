-- A refund request whose reply was lost, and which the processor confirms it never received, is closed as 'failed' so the payment can be refunded again.
ALTER TABLE retail_refund_requests DROP CONSTRAINT IF EXISTS retail_refund_requests_state_check;
ALTER TABLE retail_refund_requests ADD CONSTRAINT retail_refund_requests_state_check CHECK(state IN ('queued','submitting','submitted','confirmed','needs_review','failed'));
DROP INDEX IF EXISTS refund_one_unresolved;
CREATE UNIQUE INDEX refund_one_unresolved ON retail_refund_requests(organisation_id,seller_id,payment_id) WHERE state NOT IN ('confirmed','failed');
-- Upgrades below the CURRENCY's minimum charge are applied free (it used to be a flat 0.50, which processors refuse for e.g. SEK, CZK or MXN). 15.00 (CZK) is the largest minimum we support.
ALTER TABLE subscription_plan_history DROP CONSTRAINT IF EXISTS subscription_plan_history_waived_minor_check;
ALTER TABLE subscription_plan_history ADD CONSTRAINT subscription_plan_history_waived_minor_check CHECK(waived_minor>=0 AND waived_minor<1500);
