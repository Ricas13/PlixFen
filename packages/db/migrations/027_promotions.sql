ALTER TABLE checkout_intents ADD COLUMN original_price_minor bigint CHECK(original_price_minor>0);
CREATE TABLE retail_promotions(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,code text NOT NULL CHECK(code ~ '^[A-Z0-9_-]{3,32}$'),
 discount_kind text NOT NULL CHECK(discount_kind IN ('percent','fixed')),discount_value integer NOT NULL CHECK(discount_value>0),
 currency text CHECK(currency IN ('GBP','USD','EUR')),scope text NOT NULL CHECK(scope IN ('new','extension','both')),
 max_uses integer NOT NULL CHECK(max_uses>0),max_per_customer integer NOT NULL CHECK(max_per_customer>0 AND max_per_customer<=max_uses),
 starts_at timestamptz NOT NULL DEFAULT now(),ends_at timestamptz NOT NULL,enabled boolean NOT NULL DEFAULT true,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,code),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id),
 CHECK(ends_at>starts_at),CHECK((discount_kind='percent' AND discount_value<100 AND currency IS NULL) OR (discount_kind='fixed' AND currency IS NOT NULL))
);
CREATE TABLE retail_promotion_redemptions(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,checkout_id uuid NOT NULL,promotion_id uuid NOT NULL,customer_id uuid NOT NULL,
 discount_minor bigint NOT NULL CHECK(discount_minor>0),original_minor bigint NOT NULL CHECK(original_minor>discount_minor),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,checkout_id),FOREIGN KEY(organisation_id,seller_id,checkout_id) REFERENCES checkout_intents(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,promotion_id) REFERENCES retail_promotions(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id)
);
CREATE INDEX promotion_redemptions_count ON retail_promotion_redemptions(organisation_id,seller_id,promotion_id,customer_id);
