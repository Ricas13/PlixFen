-- Sellers choose a working currency (symbol or ISO code, resolved by the application against the supported list), and the old
-- three-currency CHECK constraints are replaced by a format check; the supported list is enforced centrally in code.
CREATE TABLE seller_preferences(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
ALTER TABLE seller_preferences ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON seller_preferences AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON seller_preferences AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
DO $$
DECLARE r record;col text;
BEGIN
 FOR r IN SELECT c.conrelid::regclass AS tbl,c.conname,pg_get_constraintdef(c.oid) AS def FROM pg_constraint c WHERE c.contype='c' AND pg_get_constraintdef(c.oid) LIKE '%''GBP''%' AND pg_get_constraintdef(c.oid) LIKE '%''USD''%' AND pg_get_constraintdef(c.oid) LIKE '%''EUR''%' AND pg_get_constraintdef(c.oid) NOT LIKE '%OR%' LOOP
  col:=(regexp_match(r.def,'CHECK \(+(\w+)'))[1];
  IF col IS NULL OR col NOT LIKE '%currency%' THEN CONTINUE; END IF;
  EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',r.tbl,r.conname);
  EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I CHECK (%I ~ ''^[A-Z]{3}$'')',r.tbl,r.conname,col);
 END LOOP;
END $$;
