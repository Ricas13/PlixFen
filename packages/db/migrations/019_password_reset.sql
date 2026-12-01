CREATE TABLE password_reset_requests(
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,token_hash text NOT NULL UNIQUE,token_box text,expires_at timestamptz NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT now(),sent_at timestamptz,used_at timestamptz,attempts integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now()
);
