-- Seller custom domains. A hostname belongs to exactly one seller (globally unique), is proven by a DNS TXT record and
-- routed by CNAME/A, and is served only while verification holds. Customers only: staff always use the platform host.
CREATE TABLE custom_domains(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,hostname text NOT NULL UNIQUE CHECK(hostname=lower(hostname) AND length(hostname)<=253),
 token text NOT NULL CHECK(token ~ '^plixfen-verify=[a-f0-9]{32}$'),state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','active','failed')),
 failures integer NOT NULL DEFAULT 0,verified_at timestamptz,checked_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE INDEX custom_domains_seller ON custom_domains(organisation_id,seller_id);
ALTER TABLE custom_domains ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON custom_domains AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON custom_domains AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
