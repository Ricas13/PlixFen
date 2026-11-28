CREATE TABLE paypal_sandbox_credentials(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,merchant_id uuid NOT NULL,credential_box text NOT NULL,webhook_id text NOT NULL,
 PRIMARY KEY(organisation_id,seller_id,merchant_id),FOREIGN KEY(organisation_id,seller_id,merchant_id) REFERENCES merchant_accounts(organisation_id,seller_id,id)
);
CREATE UNIQUE INDEX merchant_callback_unique ON merchant_accounts(id);
