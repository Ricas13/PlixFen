ALTER TABLE recurring_contracts ADD COLUMN current_version_id uuid,ADD COLUMN current_price_minor bigint,ADD COLUMN current_name text;
CREATE TABLE recurring_plan_changes(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,contract_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('upgrade','downgrade')),
 from_version_id uuid NOT NULL,to_version_id uuid NOT NULL,new_name text NOT NULL,new_price_minor bigint NOT NULL CHECK(new_price_minor>0),currency text NOT NULL,duration_days integer NOT NULL,
 effective_from timestamptz NOT NULL,state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','applied','revert_pending','cancelled','completed')),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,contract_id) REFERENCES recurring_contracts(organisation_id,seller_id,id)
);
CREATE UNIQUE INDEX recurring_one_open_change ON recurring_plan_changes(organisation_id,seller_id,contract_id) WHERE state IN ('pending','applied','revert_pending');
ALTER TABLE recurring_plan_changes ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON recurring_plan_changes AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON recurring_plan_changes AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
