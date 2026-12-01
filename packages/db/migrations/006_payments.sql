CREATE TABLE merchant_accounts(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,provider text NOT NULL CHECK(provider IN ('stripe','paypal')),
 external_account_id text NOT NULL,test_mode boolean NOT NULL DEFAULT true,status text NOT NULL CHECK(status IN ('pending','verified','disabled')),
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(provider,external_account_id,test_mode),
 FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE TABLE checkout_intents(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,customer_id uuid NOT NULL,merchant_id uuid NOT NULL,version_id uuid NOT NULL,server_id uuid NOT NULL,provider text NOT NULL,
 name text NOT NULL,price_minor bigint NOT NULL CHECK(price_minor>0),currency text NOT NULL CHECK(currency IN ('GBP','USD','EUR')),duration_days integer NOT NULL CHECK(duration_days>0),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','settled','expired','review')),expires_at timestamptz NOT NULL,external_session_id text,subscription_id uuid,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,merchant_id,external_session_id),
 FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,merchant_id) REFERENCES merchant_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,version_id,provider) REFERENCES plan_versions(organisation_id,seller_id,id,provider),
 FOREIGN KEY(organisation_id,server_id,provider) REFERENCES media_servers(organisation_id,id,provider),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id)
);
CREATE UNIQUE INDEX checkout_one_pending ON checkout_intents(organisation_id,seller_id,customer_id,version_id,server_id) WHERE state='pending';
CREATE TABLE payment_transactions(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,merchant_id uuid NOT NULL,checkout_id uuid NOT NULL,external_payment_id text NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor>0),currency text NOT NULL,settled_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,merchant_id,external_payment_id),UNIQUE(organisation_id,seller_id,checkout_id),
 FOREIGN KEY(organisation_id,seller_id,merchant_id) REFERENCES merchant_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,checkout_id) REFERENCES checkout_intents(organisation_id,seller_id,id)
);
CREATE TABLE paid_value_intervals(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,subscription_id uuid NOT NULL,payment_id uuid NOT NULL,
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,paid_minor bigint NOT NULL CHECK(paid_minor>0),currency text NOT NULL,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,payment_id),CHECK(ends_at>starts_at),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,payment_id) REFERENCES payment_transactions(organisation_id,seller_id,id)
);
