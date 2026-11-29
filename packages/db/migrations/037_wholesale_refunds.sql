CREATE TABLE wholesale_refund_policies(
 organisation_id uuid PRIMARY KEY REFERENCES organisations(id),
 credits_mode text NOT NULL DEFAULT 'manual' CHECK(credits_mode IN ('manual','auto_reclaim_unspent')),
 membership_mode text NOT NULL DEFAULT 'manual' CHECK(membership_mode IN ('manual','auto_shorten_unused')),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wholesale_refund_cases(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,purchase_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('credits','membership')),
 purchased_units bigint NOT NULL CHECK(purchased_units>0),price_minor bigint NOT NULL CHECK(price_minor>0),refunded_minor bigint NOT NULL CHECK(refunded_minor>0),
 entitlement_units bigint NOT NULL CHECK(entitlement_units>=0),reclaimed_units bigint NOT NULL DEFAULT 0 CHECK(reclaimed_units>=0),written_off_units bigint NOT NULL DEFAULT 0 CHECK(written_off_units>=0),recovered_units bigint NOT NULL DEFAULT 0 CHECK(recovered_units>=0),
 state text NOT NULL CHECK(state IN ('open','resolved')),created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,purchase_id),
 CHECK(reclaimed_units+written_off_units+recovered_units<=entitlement_units),CHECK(refunded_minor<=price_minor)
);
ALTER TABLE wholesale_refund_policies ENABLE ROW LEVEL SECURITY;ALTER TABLE wholesale_refund_cases ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON wholesale_refund_policies AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON wholesale_refund_policies AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
CREATE POLICY tenant_isolation ON wholesale_refund_cases AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON wholesale_refund_cases AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
