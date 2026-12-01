-- Per-user guided onboarding progress. Completion of most steps is derived from real data; this table only records what a
-- person explicitly skipped, marked done (for steps that cannot be detected), or dismissed ('*tour').
CREATE TABLE onboarding_state(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,user_id uuid NOT NULL,step text NOT NULL CHECK(step ~ '^[a-z_*]{1,40}$'),
 state text NOT NULL CHECK(state IN ('done','skipped','dismissed')),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,user_id,step),
 FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id),FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);
ALTER TABLE onboarding_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON onboarding_state AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON onboarding_state AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
