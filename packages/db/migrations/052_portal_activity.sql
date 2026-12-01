-- Portal activity log: one row per authenticated portal request (page views and actions), recorded after the response
-- completes. Stores the normalised route (identifiers replaced), never query strings, bodies, cookies or tokens. The
-- address is kept for monitoring and is pruned with the rest of the row after the retention period (default 90 days).
CREATE TABLE portal_activity(
 organisation_id uuid NOT NULL,id uuid NOT NULL,seller_id uuid NOT NULL,user_id uuid NOT NULL,role text NOT NULL,
 method text NOT NULL CHECK(method IN ('GET','POST')),route text NOT NULL CHECK(length(route)<=160),status integer NOT NULL,
 address text,user_agent text,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE INDEX portal_activity_time ON portal_activity(organisation_id,created_at DESC);
CREATE INDEX portal_activity_user ON portal_activity(organisation_id,user_id,created_at DESC);
ALTER TABLE portal_activity ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON portal_activity AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON portal_activity AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
