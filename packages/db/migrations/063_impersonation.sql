-- Impersonation: a short session that acts as another user. It records who is really behind it, why, and which session to return to.
-- If the original (parent) session ends, the impersonation ends with it.
ALTER TABLE web_sessions ADD COLUMN IF NOT EXISTS impersonator_user_id uuid REFERENCES users(id);
ALTER TABLE web_sessions ADD COLUMN IF NOT EXISTS parent_token_hash text REFERENCES web_sessions(token_hash) ON DELETE CASCADE;
ALTER TABLE web_sessions ADD COLUMN IF NOT EXISTS impersonation_reason text CHECK(impersonation_reason IS NULL OR length(impersonation_reason)<=200);
ALTER TABLE web_sessions ADD CONSTRAINT impersonation_is_complete CHECK((impersonator_user_id IS NULL)=(parent_token_hash IS NULL));
-- Activity done through an impersonation session is tagged with the person who really did it.
ALTER TABLE portal_activity ADD COLUMN IF NOT EXISTS impersonator_id uuid;
