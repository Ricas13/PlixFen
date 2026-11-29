CREATE TABLE notification_settings(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,low_credit_units integer NOT NULL DEFAULT 20 CHECK(low_credit_units>=0),expiry_notice_days integer NOT NULL DEFAULT 3 CHECK(expiry_notice_days BETWEEN 1 AND 30),
 updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE TABLE notification_preferences(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,customer_id uuid NOT NULL,email_enabled boolean NOT NULL DEFAULT true,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,customer_id),FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id)
);
CREATE TABLE inbox_notifications(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,audience text NOT NULL CHECK(audience IN ('staff','customer')),customer_id uuid,
 kind text NOT NULL,message text NOT NULL CHECK(char_length(message)<=400),event_key text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),read_at timestamptz,
 email_state text NOT NULL DEFAULT 'none' CHECK(email_state IN ('none','queued','sending','sent','needs_review')),email_lease_until timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id),
 CHECK((audience='customer')=(customer_id IS NOT NULL))
);
CREATE UNIQUE INDEX inbox_event_unique ON inbox_notifications(organisation_id,seller_id,audience,coalesce(customer_id,'00000000-0000-0000-0000-000000000000'::uuid),event_key);
CREATE INDEX inbox_unread ON inbox_notifications(organisation_id,seller_id,audience,customer_id,created_at DESC);
DO $$ DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['notification_settings','notification_preferences','inbox_notifications'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org())',t);
 EXECUTE format('CREATE POLICY system_access ON %I AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true)',t);
END LOOP;END $$;
