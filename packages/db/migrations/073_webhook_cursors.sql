-- Outbound webhook scanning uses a compound (timestamp, id) cursor per endpoint and event type, so a page boundary can fall between rows with identical timestamps
-- without skipping any, and progress is saved after every page so an interrupted scan resumes where it stopped.
CREATE TABLE IF NOT EXISTS webhook_cursors(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,endpoint_id uuid NOT NULL,event_type text NOT NULL,
 at timestamptz NOT NULL,after_id uuid NOT NULL,
 floor_at timestamptz NOT NULL, -- the endpoint's start: events older than this are never delivered, however far the look-back reaches
 PRIMARY KEY(organisation_id,seller_id,endpoint_id,event_type),
 FOREIGN KEY(organisation_id,seller_id,endpoint_id) REFERENCES webhook_endpoints(organisation_id,seller_id,id) ON DELETE CASCADE
);
INSERT INTO webhook_cursors(organisation_id,seller_id,endpoint_id,event_type,at,after_id,floor_at)
 SELECT e.organisation_id,e.seller_id,e.id,ev,e.cursor_at,'00000000-0000-0000-0000-000000000000',e.cursor_at FROM webhook_endpoints e,unnest(e.events) ev ON CONFLICT DO NOTHING;
ALTER TABLE webhook_cursors ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='webhook_cursors' AND policyname='tenant_isolation') THEN
  CREATE POLICY tenant_isolation ON webhook_cursors AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
  CREATE POLICY system_access ON webhook_cursors AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
 END IF;
END $$;
