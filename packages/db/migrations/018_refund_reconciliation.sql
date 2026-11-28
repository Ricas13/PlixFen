CREATE TABLE payment_refund_totals(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,payment_id uuid NOT NULL,external_charge_id text NOT NULL,
 refunded_minor bigint NOT NULL CHECK(refunded_minor>0),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,payment_id),
 FOREIGN KEY(organisation_id,seller_id,payment_id) REFERENCES payment_transactions(organisation_id,seller_id,id)
);
