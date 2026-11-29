CREATE TABLE reconciliation_runs(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,merchant_id uuid NOT NULL,provider text NOT NULL,window_start timestamptz NOT NULL,
 started_at timestamptz NOT NULL DEFAULT now(),finished_at timestamptz,state text NOT NULL DEFAULT 'running' CHECK(state IN ('running','completed','failed')),
 internal_count integer NOT NULL DEFAULT 0,processor_count integer NOT NULL DEFAULT 0,finding_count integer NOT NULL DEFAULT 0,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id,merchant_id) REFERENCES merchant_accounts(organisation_id,seller_id,id)
);
CREATE TABLE reconciliation_findings(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,run_id uuid NOT NULL,merchant_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('missing_internal','missing_at_processor','amount_mismatch','refund_mismatch','status_mismatch')),
 external_id text NOT NULL,expected_minor bigint,actual_minor bigint,currency text,detail text,state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','acknowledged')),
 created_at timestamptz NOT NULL DEFAULT now(),acknowledged_by uuid,acknowledged_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id,run_id) REFERENCES reconciliation_runs(organisation_id,seller_id,id)
);
CREATE UNIQUE INDEX reconciliation_open_finding ON reconciliation_findings(organisation_id,seller_id,merchant_id,kind,external_id) WHERE state='open';
ALTER TABLE reconciliation_runs ENABLE ROW LEVEL SECURITY;ALTER TABLE reconciliation_findings ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON reconciliation_runs AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON reconciliation_runs AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
CREATE POLICY tenant_isolation ON reconciliation_findings AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON reconciliation_findings AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
