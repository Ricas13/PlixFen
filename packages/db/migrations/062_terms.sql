-- Terms of service and privacy policy links per storefront, versioned, and a record of who accepted which version.
ALTER TABLE seller_branding ADD COLUMN IF NOT EXISTS terms_url text CHECK(terms_url IS NULL OR (length(terms_url)<=300 AND terms_url ~ '^https://'));
ALTER TABLE seller_branding ADD COLUMN IF NOT EXISTS privacy_url text CHECK(privacy_url IS NULL OR (length(privacy_url)<=300 AND privacy_url ~ '^https://'));
ALTER TABLE seller_branding ADD COLUMN IF NOT EXISTS terms_version integer NOT NULL DEFAULT 0;
CREATE TABLE terms_acceptances(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,user_id uuid NOT NULL,terms_version integer NOT NULL,terms_url text,privacy_url text,
 source text NOT NULL CHECK(source IN ('register','join','update')),accepted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,user_id,terms_version),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id),FOREIGN KEY(user_id) REFERENCES users(id)
);
ALTER TABLE terms_acceptances ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON terms_acceptances AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON terms_acceptances AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
