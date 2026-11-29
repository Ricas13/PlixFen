ALTER TABLE migration_executions DROP CONSTRAINT migration_executions_state_check;
ALTER TABLE migration_executions ADD CONSTRAINT migration_executions_state_check CHECK(state IN ('queued','creating','staged','needs_review','completed','rolled_back','recovered'));
DROP INDEX migration_one_active;
CREATE UNIQUE INDEX migration_one_active ON migration_executions(organisation_id,seller_id,subscription_id) WHERE state NOT IN ('completed','rolled_back','recovered');
