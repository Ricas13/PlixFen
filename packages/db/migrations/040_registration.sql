CREATE TABLE storefront_registration(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,enabled boolean NOT NULL DEFAULT false,daily_cap integer NOT NULL DEFAULT 100 CHECK(daily_cap BETWEEN 1 AND 10000),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE TABLE registration_events(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL DEFAULT gen_random_uuid(),user_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id)
);
CREATE INDEX registration_events_recent ON registration_events(organisation_id,seller_id,created_at);
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['storefront_registration','registration_events'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org())',t);
 EXECUTE format('CREATE POLICY system_access ON %I AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true)',t);
END LOOP;END $$;
