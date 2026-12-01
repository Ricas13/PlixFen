ALTER TABLE checkout_intents ADD COLUMN launch_started_at timestamptz;
UPDATE checkout_intents SET launch_started_at=now() WHERE external_session_id IS NOT NULL;
ALTER TABLE checkout_intents ADD COLUMN extension_of uuid;
ALTER TABLE checkout_intents ADD FOREIGN KEY(organisation_id,seller_id,extension_of) REFERENCES commercial_subscriptions(organisation_id,seller_id,id);
CREATE INDEX checkout_capacity ON checkout_intents(organisation_id,server_id,state);
CREATE INDEX subscription_capacity ON commercial_subscriptions(organisation_id,server_id,state,period_end);
