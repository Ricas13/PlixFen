ALTER TABLE reseller_funding_purchases ADD COLUMN billing_mode text NOT NULL DEFAULT 'one_time' CHECK(billing_mode IN ('one_time','recurring'));
ALTER TABLE reseller_funding_purchases ADD CHECK(billing_mode='one_time' OR (kind='membership' AND amount<=365));
CREATE TABLE reseller_membership_contracts(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,checkout_id uuid NOT NULL,external_subscription_id text,
 status text NOT NULL CHECK(status IN ('awaiting_payment','active','past_due','ended')),cancel_at_end boolean NOT NULL DEFAULT false,
 last_period_end timestamptz,created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,checkout_id),FOREIGN KEY(organisation_id,seller_id,checkout_id) REFERENCES reseller_funding_purchases(organisation_id,seller_id,id)
);
CREATE UNIQUE INDEX reseller_membership_one_open ON reseller_membership_contracts(organisation_id,seller_id) WHERE status<>'ended';
CREATE UNIQUE INDEX reseller_membership_external ON reseller_membership_contracts(external_subscription_id) WHERE external_subscription_id IS NOT NULL;
CREATE TABLE reseller_membership_receipts(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,checkout_id uuid NOT NULL,external_invoice_id text NOT NULL,external_payment_id text NOT NULL,
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,amount_minor bigint NOT NULL CHECK(amount_minor>0),currency text NOT NULL CHECK(currency IN ('GBP','USD','EUR')),
 PRIMARY KEY(organisation_id,seller_id,external_invoice_id),UNIQUE(organisation_id,seller_id,external_payment_id),UNIQUE(organisation_id,seller_id,checkout_id,starts_at),
 FOREIGN KEY(organisation_id,seller_id,checkout_id) REFERENCES reseller_membership_contracts(organisation_id,seller_id,checkout_id),CHECK(ends_at>starts_at)
);
