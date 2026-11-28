CREATE TABLE account_invitations(
 token_hash text PRIMARY KEY,organisation_id uuid NOT NULL,seller_id uuid NOT NULL,
 customer_id uuid,email text NOT NULL,role text NOT NULL CHECK(role IN ('reseller','customer')),
 created_by uuid NOT NULL REFERENCES users(id),expires_at timestamptz NOT NULL,used_at timestamptz,
 FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id),
 FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id),
 CHECK((role='customer')=(customer_id IS NOT NULL))
);
CREATE TABLE customer_user_links(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,customer_id uuid NOT NULL,user_id uuid NOT NULL,
 PRIMARY KEY(organisation_id,seller_id,customer_id),UNIQUE(organisation_id,seller_id,user_id),
 FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,user_id) REFERENCES memberships(organisation_id,seller_id,user_id)
);
