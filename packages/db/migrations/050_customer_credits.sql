-- Unused prepaid value released by a plan change is kept as customer credit instead of being destroyed.
CREATE TABLE customer_value_credits(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,customer_id uuid NOT NULL,currency text NOT NULL CHECK(currency IN ('GBP','USD','EUR')),
 amount_minor bigint NOT NULL CHECK(amount_minor>0),reason text NOT NULL,source_subscription_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,source_subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id)
);
-- A credit application is tied to one checkout. It counts as consumed only while that checkout is settled or still pending and
-- unexpired, so abandoned or expired checkouts release the credit with no explicit cleanup.
CREATE TABLE customer_credit_applications(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,checkout_id uuid NOT NULL,customer_id uuid NOT NULL,currency text NOT NULL,amount_minor bigint NOT NULL CHECK(amount_minor>0),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,checkout_id),
 FOREIGN KEY(organisation_id,seller_id,checkout_id) REFERENCES checkout_intents(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id)
);
CREATE INDEX customer_credit_by_customer ON customer_value_credits(organisation_id,seller_id,customer_id,currency);
-- After value is carved out as credit, further immediate upgrades on the same paid period are blocked (no double counting).
ALTER TABLE commercial_subscriptions ADD COLUMN value_carved_until timestamptz;
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['customer_value_credits','customer_credit_applications'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org())',t);
 EXECUTE format('CREATE POLICY system_access ON %I AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true)',t);
END LOOP;END $$;
