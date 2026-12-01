CREATE TABLE membership_price_schedule(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,checkout_id uuid NOT NULL,effective_from timestamptz NOT NULL,
 price_minor bigint NOT NULL CHECK(price_minor>0),currency text NOT NULL,state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','applied')),
 created_at timestamptz NOT NULL DEFAULT now(),applied_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,checkout_id,effective_from),
 FOREIGN KEY(organisation_id,seller_id,checkout_id) REFERENCES reseller_membership_contracts(organisation_id,seller_id,checkout_id)
);
ALTER TABLE membership_price_schedule ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON membership_price_schedule AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON membership_price_schedule AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
