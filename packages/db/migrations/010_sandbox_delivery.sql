ALTER TABLE media_servers ADD COLUMN sandbox_only boolean NOT NULL DEFAULT false;
ALTER TABLE media_servers ADD COLUMN customer_url text;
ALTER TABLE desired_access DROP CONSTRAINT desired_access_delivery_state_check;
ALTER TABLE desired_access ADD CONSTRAINT desired_access_delivery_state_check CHECK(delivery_state IN ('blocked_certification','blocked_configuration','pending','verified','suspended','needs_review'));
CREATE TABLE sandbox_assignments(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,subscription_id uuid NOT NULL,server_id uuid NOT NULL,
 username text NOT NULL,external_user_id text,password_box text,
 state text NOT NULL CHECK(state IN ('pending','creating','staged','verified','suspended','needs_review')),
 observed_policy jsonb,updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,subscription_id),UNIQUE(organisation_id,server_id,external_user_id),UNIQUE(organisation_id,server_id,username),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,server_id) REFERENCES media_servers(organisation_id,id)
);
