-- Immediate plan changes whose prorated difference is below the processor minimum (or zero) are applied without a payment.
-- The waived amount is recorded; remaining customer value is never reduced (changes with unused value stay manual review).
ALTER TABLE subscription_plan_history ALTER COLUMN payment_id DROP NOT NULL;
ALTER TABLE subscription_plan_history ADD COLUMN waived_minor bigint CHECK(waived_minor IS NULL OR waived_minor BETWEEN 0 AND 49);
ALTER TABLE subscription_plan_history DROP CONSTRAINT subscription_plan_history_change_kind_check;
ALTER TABLE subscription_plan_history ADD CONSTRAINT subscription_plan_history_change_kind_check CHECK(change_kind IN ('upgrade','downgrade_renewal','upgrade_zero_charge'));
ALTER TABLE subscription_plan_history ADD CONSTRAINT subscription_plan_history_payment_rule CHECK((change_kind='upgrade_zero_charge')=(payment_id IS NULL) AND ((change_kind='upgrade_zero_charge')=(waived_minor IS NOT NULL)));
