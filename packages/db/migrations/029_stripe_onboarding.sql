CREATE TABLE stripe_test_onboarding(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,request_id uuid NOT NULL,external_account_id text UNIQUE,started_at timestamptz NOT NULL DEFAULT now(),completed_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
