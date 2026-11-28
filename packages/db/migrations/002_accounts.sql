ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash text;
CREATE TABLE IF NOT EXISTS web_sessions(
 token_hash text PRIMARY KEY, csrf_token text NOT NULL,
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,user_id uuid NOT NULL,
 expires_at timestamptz NOT NULL,
 FOREIGN KEY(organisation_id,seller_id,user_id) REFERENCES memberships(organisation_id,seller_id,user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS web_sessions_expiry ON web_sessions(expires_at);
