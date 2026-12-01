-- A seller's own outgoing mail server for customer emails. The password is stored encrypted (AUTH_ENCRYPTION_KEY, bound to this row).
CREATE TABLE seller_smtp(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,host text NOT NULL CHECK(length(host)<=253),port integer NOT NULL CHECK(port IN (465,587,2525)),
 username text NOT NULL CHECK(length(username)<=200),credential_box text NOT NULL,from_address text NOT NULL CHECK(length(from_address)<=254),from_name text NOT NULL DEFAULT '' CHECK(length(from_name)<=80),
 reply_to text CHECK(reply_to IS NULL OR length(reply_to)<=254),enabled boolean NOT NULL DEFAULT false,verified_at timestamptz,last_error text CHECK(last_error IS NULL OR last_error ~ '^[a-z_]{1,40}$'),
 last_ok_at timestamptz,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
ALTER TABLE seller_smtp ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON seller_smtp AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON seller_smtp AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
