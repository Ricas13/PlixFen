CREATE TABLE paypal_plans(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,merchant_id uuid NOT NULL,version_id uuid NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor>0),currency text NOT NULL,duration_days integer NOT NULL CHECK(duration_days BETWEEN 1 AND 365),
 external_product_id text NOT NULL,external_plan_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,merchant_id,version_id,amount_minor,currency,duration_days),
 UNIQUE(organisation_id,seller_id,merchant_id,external_plan_id),
 FOREIGN KEY(organisation_id,seller_id,merchant_id) REFERENCES merchant_accounts(organisation_id,seller_id,id)
);
ALTER TABLE recurring_contracts ADD COLUMN external_plan_id text,ADD COLUMN created_at timestamptz NOT NULL DEFAULT now(),ADD COLUMN last_synced_at timestamptz;
ALTER TABLE paypal_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON paypal_plans AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON paypal_plans AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
