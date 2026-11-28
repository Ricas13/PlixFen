ALTER TABLE checkout_intents ADD COLUMN billing_mode text NOT NULL DEFAULT 'one_time' CHECK(billing_mode IN ('one_time','recurring'));
CREATE TABLE recurring_contracts(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,merchant_id uuid NOT NULL,checkout_id uuid NOT NULL,customer_id uuid NOT NULL,version_id uuid NOT NULL,server_id uuid NOT NULL,provider text NOT NULL,
 external_subscription_id text NOT NULL,subscription_id uuid,status text NOT NULL CHECK(status IN ('awaiting_payment','active','past_due','ended')),cancel_at_end boolean NOT NULL DEFAULT false,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,merchant_id,external_subscription_id),UNIQUE(organisation_id,seller_id,checkout_id),
 FOREIGN KEY(organisation_id,seller_id,merchant_id) REFERENCES merchant_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,checkout_id) REFERENCES checkout_intents(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,version_id,provider) REFERENCES plan_versions(organisation_id,seller_id,id,provider),
 FOREIGN KEY(organisation_id,server_id,provider) REFERENCES media_servers(organisation_id,id,provider),
 FOREIGN KEY(organisation_id,seller_id,subscription_id) REFERENCES commercial_subscriptions(organisation_id,seller_id,id)
);
CREATE TABLE recurring_invoice_receipts(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,merchant_id uuid NOT NULL,external_invoice_id text NOT NULL,contract_id uuid NOT NULL,payment_id uuid NOT NULL,
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,CHECK(ends_at>starts_at),
 PRIMARY KEY(organisation_id,seller_id,merchant_id,external_invoice_id),
 UNIQUE(organisation_id,seller_id,contract_id,starts_at),
 FOREIGN KEY(organisation_id,seller_id,contract_id) REFERENCES recurring_contracts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,payment_id) REFERENCES payment_transactions(organisation_id,seller_id,id)
);
CREATE UNIQUE INDEX recurring_one_open_contract ON recurring_contracts(organisation_id,seller_id,customer_id,version_id,server_id) WHERE status<>'ended';
