CREATE TABLE migration_executions (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, batch_seller_id uuid NOT NULL, batch_id uuid NOT NULL,
 seller_id uuid NOT NULL, subscription_id uuid NOT NULL, customer_id uuid NOT NULL,
 source_id uuid NOT NULL, destination_id uuid NOT NULL, source_external_id text NOT NULL,
 destination_external_id text, password_box text, state text NOT NULL CHECK(state IN ('queued','creating','staged','needs_review','completed','rolled_back')),
 error_code text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(organisation_id,batch_seller_id,batch_id,seller_id,subscription_id) REFERENCES migration_preview_targets(organisation_id,batch_seller_id,batch_id,subscription_seller_id,subscription_id),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,source_id) REFERENCES media_servers(organisation_id,id),
 FOREIGN KEY(organisation_id,destination_id) REFERENCES media_servers(organisation_id,id),
 CHECK(source_id<>destination_id), UNIQUE(organisation_id,batch_seller_id,batch_id,seller_id,subscription_id)
);
CREATE UNIQUE INDEX migration_one_active ON migration_executions(organisation_id,seller_id,subscription_id) WHERE state NOT IN ('completed','rolled_back');
