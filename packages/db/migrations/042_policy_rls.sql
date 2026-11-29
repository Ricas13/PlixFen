-- Operator-managed tenant policy: tenants may read their own row; only the system role writes.
ALTER TABLE platform_tenant_policy ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON platform_tenant_policy AS PERMISSIVE FOR SELECT TO plixfen_runtime USING (organisation_id = app_org());
CREATE POLICY system_access ON platform_tenant_policy AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
