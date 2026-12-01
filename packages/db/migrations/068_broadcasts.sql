-- Email to a seller's own customers (announcements, offers), sent through the seller's own verified mail server, with templates and a one-click opt-out.
CREATE TABLE email_templates(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,name text NOT NULL CHECK(length(name) BETWEEN 1 AND 60),
 subject text NOT NULL CHECK(length(subject) BETWEEN 1 AND 150),body text NOT NULL CHECK(length(body) BETWEEN 1 AND 5000),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,name),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE TABLE broadcasts(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,subject text NOT NULL CHECK(length(subject) BETWEEN 1 AND 150),body text NOT NULL CHECK(length(body) BETWEEN 1 AND 5000),
 segment text NOT NULL CHECK(segment IN ('all','active','lapsed','never')),state text NOT NULL DEFAULT 'sending' CHECK(state IN ('sending','done','cancelled')),
 created_by uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE INDEX broadcasts_recent ON broadcasts(organisation_id,seller_id,created_at DESC);
CREATE TABLE broadcast_recipients(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,broadcast_id uuid NOT NULL,customer_id uuid NOT NULL,email text NOT NULL,name text NOT NULL DEFAULT '',
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','failed','skipped')),error text CHECK(error IS NULL OR length(error)<=60),lease_until timestamptz,sent_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,broadcast_id,customer_id),FOREIGN KEY(organisation_id,seller_id,broadcast_id) REFERENCES broadcasts(organisation_id,seller_id,id) ON DELETE CASCADE
);
CREATE INDEX broadcast_recipients_pending ON broadcast_recipients(state,lease_until) WHERE state IN ('pending','sending');
CREATE TABLE email_optouts(organisation_id uuid NOT NULL,seller_id uuid NOT NULL,email text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organisation_id,seller_id,email));
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['email_templates','broadcasts','broadcast_recipients','email_optouts'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org())',t);
 EXECUTE format('CREATE POLICY system_access ON %I AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true)',t);
END LOOP; END $$;
