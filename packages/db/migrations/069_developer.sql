-- Seller developer tools: signed outgoing webhooks and read-only API tokens. A seller can only ever reach their own data.
CREATE TABLE webhook_endpoints(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,url text NOT NULL CHECK(length(url)<=300),secret_box text NOT NULL,
 events text[] NOT NULL CHECK(cardinality(events) BETWEEN 1 AND 10),enabled boolean NOT NULL DEFAULT true,disabled_reason text CHECK(disabled_reason IS NULL OR length(disabled_reason)<=100),
 failures integer NOT NULL DEFAULT 0,cursor_at timestamptz NOT NULL DEFAULT now(),created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE TABLE webhook_deliveries(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,endpoint_id uuid NOT NULL,event_type text NOT NULL CHECK(length(event_type)<=40),payload text NOT NULL CHECK(length(payload)<=8000),
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','sent','abandoned')),attempts integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),lease_until timestamptz,
 last_status integer,last_error text CHECK(last_error IS NULL OR length(last_error)<=60),created_at timestamptz NOT NULL DEFAULT now(),delivered_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id,endpoint_id) REFERENCES webhook_endpoints(organisation_id,seller_id,id) ON DELETE CASCADE
);
CREATE INDEX webhook_deliveries_due ON webhook_deliveries(state,next_attempt_at) WHERE state IN ('queued','sending');
CREATE INDEX webhook_deliveries_recent ON webhook_deliveries(organisation_id,seller_id,created_at DESC);
CREATE TABLE api_tokens(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,name text NOT NULL CHECK(length(name) BETWEEN 1 AND 60),token_hash text NOT NULL UNIQUE,prefix text NOT NULL,
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),last_used_at timestamptz,revoked_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['webhook_endpoints','webhook_deliveries','api_tokens'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org())',t);
 EXECUTE format('CREATE POLICY system_access ON %I AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true)',t);
END LOOP; END $$;
