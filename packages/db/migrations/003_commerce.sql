CREATE TABLE customer_accounts(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,email text NOT NULL,display_name text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,email),
 FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE TABLE reseller_agreements(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,mode text NOT NULL CHECK(mode IN ('membership','credits')),
 status text NOT NULL CHECK(status IN ('pending','active','suspended')),customer_limit integer CHECK(customer_limit>0),paid_through timestamptz,
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id),
 CHECK(mode<>'membership' OR customer_limit IS NOT NULL)
);
CREATE TABLE reseller_server_grants(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,server_id uuid NOT NULL,max_streams integer NOT NULL CHECK(max_streams>0),
 PRIMARY KEY(organisation_id,seller_id,server_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES reseller_agreements(organisation_id,seller_id),FOREIGN KEY(organisation_id,server_id) REFERENCES media_servers(organisation_id,id)
);
CREATE TABLE reseller_library_grants(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,group_id uuid NOT NULL,
 PRIMARY KEY(organisation_id,seller_id,group_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES reseller_agreements(organisation_id,seller_id),FOREIGN KEY(organisation_id,group_id) REFERENCES library_groups(organisation_id,id)
);
CREATE TABLE commercial_subscriptions(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,customer_id uuid NOT NULL,version_id uuid NOT NULL,provider text NOT NULL,server_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('pending_payment','paid','cancelled','expired')),period_start timestamptz NOT NULL,period_end timestamptz NOT NULL,
 price_minor bigint NOT NULL CHECK(price_minor>=0),currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),cancel_at_period_end boolean NOT NULL DEFAULT false,
 PRIMARY KEY(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,version_id,provider) REFERENCES plan_versions(organisation_id,seller_id,id,provider),
 FOREIGN KEY(organisation_id,server_id,provider) REFERENCES media_servers(organisation_id,id,provider),
 CHECK(period_end>period_start)
);
CREATE INDEX commercial_subscription_customer ON commercial_subscriptions(organisation_id,seller_id,customer_id);
CREATE TABLE credit_wallets(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,balance_units bigint NOT NULL DEFAULT 0 CHECK(balance_units>=0),
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES reseller_agreements(organisation_id,seller_id)
);
CREATE TABLE credit_entries(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,operation_key text NOT NULL,delta_units bigint NOT NULL CHECK(delta_units<>0),reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,operation_key),FOREIGN KEY(organisation_id,seller_id) REFERENCES credit_wallets(organisation_id,seller_id)
);
CREATE TABLE wholesale_rate_versions(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,server_id uuid NOT NULL,version integer NOT NULL CHECK(version>0),pricing jsonb NOT NULL,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,server_id,version),
 FOREIGN KEY(organisation_id,seller_id,server_id) REFERENCES reseller_server_grants(organisation_id,seller_id,server_id)
);
CREATE TABLE payment_events(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,merchant_ref text NOT NULL,provider text NOT NULL CHECK(provider IN ('stripe','paypal')),event_id text NOT NULL,kind text NOT NULL,received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,merchant_ref,provider,event_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE TABLE provider_jobs(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,operation_key text NOT NULL,kind text NOT NULL,payload jsonb NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','running','succeeded','failed')),attempts integer NOT NULL DEFAULT 0,available_at timestamptz NOT NULL DEFAULT now(),lease_until timestamptz,lease_token uuid,last_error text,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,operation_key),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE INDEX provider_jobs_due ON provider_jobs(state,available_at);
CREATE TABLE customer_overrides(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,subscription_id uuid NOT NULL,starts_at timestamptz NOT NULL,ends_at timestamptz,streams integer CHECK(streams>0),library_groups uuid[],
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id),
 CHECK(ends_at IS NULL OR ends_at>starts_at),CHECK(streams IS NOT NULL OR library_groups IS NOT NULL)
);
CREATE TABLE migration_batches(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,source_id uuid NOT NULL,destination_id uuid NOT NULL,provider text NOT NULL,state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','approved','running','completed','failed')),
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id),
 FOREIGN KEY(organisation_id,source_id,provider) REFERENCES media_servers(organisation_id,id,provider),FOREIGN KEY(organisation_id,destination_id,provider) REFERENCES media_servers(organisation_id,id,provider),
 CHECK(source_id<>destination_id)
);
CREATE TABLE migration_items(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,batch_id uuid NOT NULL,subscription_id uuid NOT NULL,state text NOT NULL CHECK(state IN ('eligible','blocked','queued','succeeded','failed')),reason text,
 PRIMARY KEY(organisation_id,seller_id,batch_id,subscription_id),
 FOREIGN KEY(organisation_id,seller_id,batch_id) REFERENCES migration_batches(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id)
);
