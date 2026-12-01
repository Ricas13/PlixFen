CREATE TABLE seller_branding(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,
 display_name text NOT NULL CHECK(char_length(display_name) BETWEEN 1 AND 60),
 accent_hex text NOT NULL CHECK(accent_hex ~ '^#[0-9a-f]{6}$'),
 logo_url text CHECK(logo_url IS NULL OR (logo_url ~ '^https://' AND char_length(logo_url)<=500)),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
ALTER TABLE seller_branding ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON seller_branding AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON seller_branding AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
