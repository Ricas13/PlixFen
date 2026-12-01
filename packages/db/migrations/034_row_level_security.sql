-- Row-level security for tenant isolation.
-- plixfen_runtime: authenticated tenant requests; rows restricted to app.org_id.
-- plixfen_system: pre-authentication flows, webhooks, workers and platform operators.
-- Both roles are NOLOGIN here; the migration service enables login with separate secrets.
-- Table owners (and superusers) are not subject to RLS, so production must run the
-- application as these roles (see compose.secure.yaml).
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='plixfen_runtime') THEN CREATE ROLE plixfen_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='plixfen_system') THEN CREATE ROLE plixfen_system NOLOGIN NOSUPERUSER NOBYPASSRLS; END IF;
END $$;

CREATE OR REPLACE FUNCTION app_org() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.org_id', true), '')::uuid $$;

DO $$
DECLARE t record;
BEGIN
 FOR t IN SELECT c.table_name FROM information_schema.columns c JOIN information_schema.tables x USING(table_schema,table_name)
          WHERE c.table_schema='public' AND c.column_name='organisation_id' AND x.table_type='BASE TABLE' LOOP
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t.table_name);
  EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t.table_name);
  EXECUTE format('CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org())', t.table_name);
  EXECUTE format('DROP POLICY IF EXISTS system_access ON %I', t.table_name);
  EXECUTE format('CREATE POLICY system_access ON %I AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true)', t.table_name);
 END LOOP;
END $$;

ALTER TABLE organisations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON organisations;
CREATE POLICY tenant_isolation ON organisations AS PERMISSIVE FOR SELECT TO plixfen_runtime USING (id = app_org());
DROP POLICY IF EXISTS system_access ON organisations;
CREATE POLICY system_access ON organisations AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
