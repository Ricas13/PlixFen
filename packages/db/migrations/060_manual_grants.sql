-- Manual access: free access (comp), cash / bank-transfer payments recorded by hand, and customers imported with an existing expiry date.
-- Each grant adds days to a normal commercial subscription (so provisioning, holds, capacity and expiry work as for any customer) and keeps this ledger row
-- for money reporting. Rows are never deleted: a mistake is voided.
CREATE TABLE manual_grants(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,customer_id uuid NOT NULL,subscription_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('comp','payment','import')),method text CHECK(method IS NULL OR method IN ('cash','bank_transfer','crypto','other')),
 days integer NOT NULL CHECK(days>0 AND days<=3650),starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,
 amount_minor bigint NOT NULL DEFAULT 0 CHECK(amount_minor>=0 AND amount_minor<=100000000000),currency text CHECK(currency IS NULL OR currency ~ '^[A-Z]{3}$'),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=200),recorded_by uuid,created_at timestamptz NOT NULL DEFAULT now(),voided_at timestamptz,voided_by uuid,
 PRIMARY KEY(organisation_id,seller_id,id),CHECK(ends_at>starts_at),
 CHECK(kind<>'payment' OR (amount_minor>0 AND currency IS NOT NULL AND method IS NOT NULL)),
 FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id)
);
CREATE INDEX manual_grants_by_subscription ON manual_grants(organisation_id,seller_id,subscription_id,ends_at DESC);
CREATE INDEX manual_grants_by_date ON manual_grants(organisation_id,seller_id,created_at DESC);
ALTER TABLE manual_grants ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON manual_grants AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON manual_grants AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
-- One place that lists every period of paid value: processor payments plus manual payments and imports. "source" lets reports tell them apart.
-- security_invoker keeps row-level security in force for whoever queries the view.
CREATE VIEW value_intervals WITH (security_invoker=true) AS
 SELECT organisation_id,seller_id,id,subscription_id,starts_at,ends_at,'processor'::text AS source FROM paid_value_intervals
 UNION ALL SELECT organisation_id,seller_id,id,subscription_id,starts_at,ends_at,kind AS source FROM manual_grants WHERE voided_at IS NULL AND kind IN ('payment','import');
-- Everyone with access in a period, including free (comp) access: used for active-customer counts.
CREATE VIEW access_intervals WITH (security_invoker=true) AS
 SELECT organisation_id,seller_id,id,subscription_id,starts_at,ends_at,source FROM value_intervals
 UNION ALL SELECT organisation_id,seller_id,id,subscription_id,starts_at,ends_at,'comp'::text FROM manual_grants WHERE voided_at IS NULL AND kind='comp';
