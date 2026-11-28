ALTER TABLE checkout_intents ADD COLUMN change_subscription_id uuid;
ALTER TABLE checkout_intents ADD COLUMN change_kind text CHECK(change_kind IN ('upgrade','downgrade_renewal'));
ALTER TABLE checkout_intents ADD COLUMN change_snapshot jsonb;
ALTER TABLE checkout_intents ADD FOREIGN KEY(organisation_id,seller_id,change_subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id);
ALTER TABLE checkout_intents ADD CHECK((change_subscription_id IS NULL AND change_kind IS NULL AND change_snapshot IS NULL) OR (change_subscription_id IS NOT NULL AND change_kind IS NOT NULL AND change_snapshot IS NOT NULL AND extension_of IS NULL));
CREATE UNIQUE INDEX one_pending_subscription_change ON checkout_intents(organisation_id,seller_id,coalesce(extension_of,change_subscription_id)) WHERE state='pending' AND coalesce(extension_of,change_subscription_id) IS NOT NULL;
CREATE TABLE scheduled_plan_changes(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,subscription_id uuid NOT NULL,target_version_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('scheduled','applied','cancelled')),scheduled_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,subscription_id),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,target_version_id) REFERENCES plan_versions(organisation_id,seller_id,id)
);
CREATE TABLE subscription_plan_history(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,subscription_id uuid NOT NULL,old_version_id uuid NOT NULL,new_version_id uuid NOT NULL,
 payment_id uuid NOT NULL,change_kind text NOT NULL CHECK(change_kind IN ('upgrade','downgrade_renewal')),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,payment_id),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,old_version_id) REFERENCES plan_versions(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,new_version_id) REFERENCES plan_versions(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,payment_id) REFERENCES payment_transactions(organisation_id,seller_id,id)
);
