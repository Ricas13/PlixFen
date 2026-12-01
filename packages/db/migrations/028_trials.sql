ALTER TABLE commercial_subscriptions DROP CONSTRAINT commercial_subscriptions_state_check;
ALTER TABLE commercial_subscriptions ADD CONSTRAINT commercial_subscriptions_state_check CHECK(state IN ('pending_payment','trial','paid','cancelled','expired'));
CREATE TABLE trial_offers(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,version_id uuid NOT NULL,hours integer NOT NULL CHECK(hours BETWEEN 1 AND 720),enabled boolean NOT NULL DEFAULT true,
 PRIMARY KEY(organisation_id,seller_id,version_id),FOREIGN KEY(organisation_id,seller_id,version_id) REFERENCES plan_versions(organisation_id,seller_id,id)
);
CREATE TABLE trial_issuances(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,customer_id uuid NOT NULL,subscription_id uuid NOT NULL,issued_at timestamptz NOT NULL DEFAULT now(),converted_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,customer_id),UNIQUE(organisation_id,seller_id,subscription_id),
 FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id)
);
ALTER TABLE checkout_intents ADD COLUMN trial_conversion_id uuid;
ALTER TABLE checkout_intents ADD FOREIGN KEY(organisation_id,seller_id,trial_conversion_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id);
ALTER TABLE checkout_intents ADD CHECK(trial_conversion_id IS NULL OR (extension_of IS NULL AND change_subscription_id IS NULL AND billing_mode='one_time'));
CREATE UNIQUE INDEX trial_conversion_pending ON checkout_intents(organisation_id,seller_id,trial_conversion_id) WHERE state='pending' AND trial_conversion_id IS NOT NULL;
