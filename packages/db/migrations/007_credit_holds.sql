ALTER TABLE credit_wallets ADD COLUMN reserved_units bigint NOT NULL DEFAULT 0 CHECK(reserved_units>=0);
ALTER TABLE credit_wallets ADD CONSTRAINT credit_wallet_reserved_limit CHECK(reserved_units<=balance_units);
CREATE TABLE credit_holds(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,operation_key text NOT NULL,units bigint NOT NULL CHECK(units>0),
 rate_version_id uuid NOT NULL,quote jsonb NOT NULL,state text NOT NULL CHECK(state IN ('reserved','captured','released')),expires_at timestamptz NOT NULL,
 PRIMARY KEY(organisation_id,seller_id,operation_key),
 FOREIGN KEY(organisation_id,seller_id) REFERENCES credit_wallets(organisation_id,seller_id),
 FOREIGN KEY(organisation_id,seller_id,rate_version_id) REFERENCES wholesale_rate_versions(organisation_id,seller_id,id)
);
