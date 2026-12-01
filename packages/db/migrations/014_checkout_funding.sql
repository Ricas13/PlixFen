CREATE TABLE checkout_funding(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,checkout_id uuid NOT NULL,
 mode text NOT NULL CHECK(mode IN ('credits','membership')),rate_version_id uuid,units bigint NOT NULL CHECK(units>=0),
 state text NOT NULL CHECK(state IN ('reserved','captured','released')),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,checkout_id),
 FOREIGN KEY(organisation_id,seller_id,checkout_id) REFERENCES checkout_intents(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,rate_version_id) REFERENCES wholesale_rate_versions(organisation_id,seller_id,id),
 CHECK((mode='membership' AND rate_version_id IS NULL AND units=0) OR (mode='credits' AND rate_version_id IS NOT NULL))
);
