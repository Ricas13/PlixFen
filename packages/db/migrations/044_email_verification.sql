ALTER TABLE users ADD COLUMN email_verified_at timestamptz;
-- Everyone who existed before this migration came in via invitation or bootstrap and is treated as verified.
UPDATE users SET email_verified_at=now();
CREATE TABLE email_verifications(
 token_hash text PRIMARY KEY,user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at timestamptz NOT NULL,used_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_verifications_user ON email_verifications(user_id,created_at DESC);
