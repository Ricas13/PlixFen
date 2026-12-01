CREATE TABLE reseller_test_funding(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,operation_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('credits','membership')),
 amount bigint NOT NULL CHECK(amount>0),reason text NOT NULL,actor_id uuid NOT NULL REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,operation_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES reseller_agreements(organisation_id,seller_id)
);
