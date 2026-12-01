CREATE TABLE reseller_funding_offers(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('credits','membership')),
 amount bigint NOT NULL CHECK(amount>0 AND amount<=100000000),price_minor bigint NOT NULL CHECK(price_minor>0),currency text NOT NULL CHECK(currency IN ('GBP','USD','EUR')),active boolean NOT NULL DEFAULT true,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES reseller_agreements(organisation_id,seller_id),CHECK(kind<>'membership' OR amount<=3650)
);
CREATE TABLE reseller_funding_purchases(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,offer_id uuid NOT NULL,merchant_seller_id uuid NOT NULL,merchant_id uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN ('credits','membership')),amount bigint NOT NULL CHECK(amount>0),price_minor bigint NOT NULL CHECK(price_minor>0),currency text NOT NULL,
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','settled','expired')),created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '30 minutes',
 launch_started_at timestamptz,external_session_id text,external_payment_id text,settled_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(id),UNIQUE(organisation_id,merchant_seller_id,merchant_id,external_payment_id),
 FOREIGN KEY(organisation_id,seller_id,offer_id) REFERENCES reseller_funding_offers(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,merchant_seller_id,merchant_id) REFERENCES merchant_accounts(organisation_id,seller_id,id)
);
CREATE UNIQUE INDEX reseller_one_pending_purchase ON reseller_funding_purchases(organisation_id,seller_id,offer_id) WHERE state='pending';
