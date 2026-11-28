CREATE TABLE retail_refund_requests(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,payment_id uuid NOT NULL,requested_minor bigint NOT NULL CHECK(requested_minor>0),
 prior_refunded_minor bigint NOT NULL CHECK(prior_refunded_minor>=0),requested_by uuid NOT NULL REFERENCES users(id),
 state text NOT NULL CHECK(state IN ('queued','submitting','submitted','confirmed','needs_review')),external_refund_id text,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id,payment_id) REFERENCES payment_transactions(organisation_id,seller_id,id)
);
CREATE UNIQUE INDEX refund_one_unresolved ON retail_refund_requests(organisation_id,seller_id,payment_id) WHERE state<>'confirmed';
