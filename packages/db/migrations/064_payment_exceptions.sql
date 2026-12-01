-- Payments that were accepted but need a person to look at them. The platform accepts a verified payment first (the customer gets access) and
-- records anything unusual here so it can be repaired by hand: wrong amount, paid after the checkout expired, paid twice, or not matched to any checkout.
CREATE TABLE payment_exceptions(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,merchant_id uuid NOT NULL,provider text NOT NULL CHECK(provider IN ('stripe','paypal')),
 external_payment_id text NOT NULL CHECK(length(external_payment_id)<=100),
 kind text NOT NULL CHECK(kind IN ('unmatched','extra_payment','amount_differs','paid_after_expiry','needs_review')),
 payment_id uuid,checkout_id uuid,subscription_id uuid,customer_id uuid,
 amount_minor bigint NOT NULL CHECK(amount_minor>=0),expected_minor bigint,currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 detail text NOT NULL DEFAULT '' CHECK(length(detail)<=300),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','resolved')),created_at timestamptz NOT NULL DEFAULT now(),
 resolved_at timestamptz,resolved_by uuid,resolution text CHECK(resolution IS NULL OR length(resolution)<=200),
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,provider,external_payment_id,kind),
 FOREIGN KEY(organisation_id,seller_id,merchant_id) REFERENCES merchant_accounts(organisation_id,seller_id,id)
);
CREATE INDEX payment_exceptions_open ON payment_exceptions(organisation_id,seller_id,state,created_at DESC);
ALTER TABLE payment_exceptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_exceptions AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON payment_exceptions AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
