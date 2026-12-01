-- Step-up re-authentication: when this session last re-entered the password (and authenticator code) for a risky action.
ALTER TABLE web_sessions ADD COLUMN IF NOT EXISTS stepped_up_at timestamptz;
-- Business expenses (servers, licences, ...) so profit is shown after costs. Amounts are stored in minor units and never converted between currencies.
-- Rows are never deleted: a mistake is voided (kept for the record, excluded from totals).
CREATE TABLE expenses(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,incurred_on date NOT NULL,category text NOT NULL CHECK(category IN ('servers','licences','software','marketing','payment_fees','support','other')),
 description text NOT NULL DEFAULT '' CHECK(length(description)<=200),amount_minor bigint NOT NULL CHECK(amount_minor>0 AND amount_minor<=100000000000),currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 recorded_by uuid,created_at timestamptz NOT NULL DEFAULT now(),voided_at timestamptz,voided_by uuid,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE INDEX expenses_by_date ON expenses(organisation_id,seller_id,incurred_on DESC);
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON expenses AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON expenses AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
