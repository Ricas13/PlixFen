CREATE TABLE stripe_connect_states(
 state_hash text PRIMARY KEY,session_hash text NOT NULL REFERENCES web_sessions(token_hash) ON DELETE CASCADE,
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,user_id uuid NOT NULL,expires_at timestamptz NOT NULL,
 FOREIGN KEY(organisation_id,seller_id,user_id) REFERENCES memberships(organisation_id,seller_id,user_id)
);
CREATE INDEX stripe_connect_expiry ON stripe_connect_states(expires_at);
