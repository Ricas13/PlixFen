-- Payment disputes (chargebacks) reported by Stripe or PayPal. One row per dispute, moved forward by the processor's later events.
CREATE TABLE payment_disputes(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,payment_id uuid NOT NULL,subscription_id uuid,
 provider text NOT NULL CHECK(provider IN ('stripe','paypal')),external_id text NOT NULL CHECK(length(external_id)<=100),
 reason text NOT NULL DEFAULT '' CHECK(length(reason)<=60),state text NOT NULL CHECK(state IN ('open','under_review','won','lost','closed')),
 amount_minor bigint NOT NULL CHECK(amount_minor>0),currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
 evidence_due_at timestamptz,opened_at timestamptz NOT NULL DEFAULT now(),closed_at timestamptz,access_held boolean NOT NULL DEFAULT false,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,provider,external_id),
 FOREIGN KEY(organisation_id,seller_id,payment_id) REFERENCES payment_transactions(organisation_id,seller_id,id)
);
CREATE INDEX payment_disputes_open ON payment_disputes(organisation_id,seller_id,state);
-- Whether a customer's access is paused while a dispute is open (the safe default), per seller.
CREATE TABLE dispute_settings(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,suspend_on_open boolean NOT NULL DEFAULT true,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
ALTER TABLE payment_disputes ENABLE ROW LEVEL SECURITY;ALTER TABLE dispute_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON payment_disputes AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON payment_disputes AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
CREATE POLICY tenant_isolation ON dispute_settings AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON dispute_settings AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
