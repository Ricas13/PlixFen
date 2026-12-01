-- Indexes found missing by the load test (tests/load): time-range reads for growth reports on large sellers.
CREATE INDEX IF NOT EXISTS payment_transactions_settled ON payment_transactions(organisation_id,seller_id,settled_at);
CREATE INDEX IF NOT EXISTS paid_value_intervals_ends ON paid_value_intervals(organisation_id,seller_id,ends_at);
CREATE INDEX IF NOT EXISTS paid_value_intervals_starts ON paid_value_intervals(organisation_id,seller_id,starts_at);
CREATE INDEX IF NOT EXISTS customer_accounts_created ON customer_accounts(organisation_id,seller_id,created_at);
CREATE INDEX IF NOT EXISTS payment_refund_totals_updated ON payment_refund_totals(organisation_id,seller_id,updated_at);
CREATE INDEX IF NOT EXISTS reseller_funding_settled_merchant ON reseller_funding_purchases(organisation_id,merchant_seller_id,settled_at) WHERE state='settled';
CREATE INDEX IF NOT EXISTS reseller_funding_settled_buyer ON reseller_funding_purchases(organisation_id,seller_id,settled_at) WHERE state='settled';
