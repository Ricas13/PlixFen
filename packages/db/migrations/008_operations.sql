ALTER TABLE media_servers ADD COLUMN max_active_customers integer CHECK(max_active_customers>0);
ALTER TABLE media_servers ADD COLUMN last_discovery_attempt_at timestamptz;
ALTER TABLE customer_overrides ADD COLUMN actor_id uuid REFERENCES users(id);
ALTER TABLE customer_overrides ADD COLUMN reason text;
CREATE TABLE migration_preview_targets(
 organisation_id uuid NOT NULL,batch_seller_id uuid NOT NULL,batch_id uuid NOT NULL,subscription_seller_id uuid NOT NULL,subscription_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('eligible','blocked')),reason text NOT NULL,policy jsonb NOT NULL,
 PRIMARY KEY(organisation_id,batch_seller_id,batch_id,subscription_seller_id,subscription_id),
 FOREIGN KEY(organisation_id,batch_seller_id,batch_id) REFERENCES migration_batches(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,subscription_seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id)
);
ALTER TABLE migration_batches ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE migration_batches ADD COLUMN actor_id uuid REFERENCES users(id);
CREATE TABLE desired_access(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,subscription_id uuid NOT NULL,policy jsonb NOT NULL,delivery_state text NOT NULL CHECK(delivery_state IN ('blocked_certification','blocked_configuration','pending')),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,subscription_id),FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id)
);
CREATE TABLE subscription_access_holds(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,subscription_id uuid NOT NULL,source text NOT NULL,source_key text NOT NULL,reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),released_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,subscription_id,source,source_key),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id)
);
CREATE TABLE worker_heartbeats(worker_name text PRIMARY KEY,last_seen_at timestamptz NOT NULL,status text NOT NULL);
