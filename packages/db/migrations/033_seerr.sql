CREATE TABLE seerr_instances(
 organisation_id uuid NOT NULL,server_id uuid NOT NULL,base_url text NOT NULL UNIQUE,credential_box text NOT NULL,enabled boolean NOT NULL DEFAULT true,
 revision integer NOT NULL DEFAULT 1,configured_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,server_id),FOREIGN KEY(organisation_id,server_id) REFERENCES media_servers(organisation_id,id)
);
CREATE TABLE seerr_account_observations(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,subscription_id uuid NOT NULL,server_id uuid NOT NULL,external_user_id text NOT NULL,instance_revision integer NOT NULL,
 state text NOT NULL CHECK(state IN ('linked','missing','protected','unavailable')),seerr_user_id integer,permissions integer,checked_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,subscription_id),FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,server_id) REFERENCES seerr_instances(organisation_id,server_id)
);
