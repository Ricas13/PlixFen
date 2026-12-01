-- Where an e-mail verification came from. A verification only counts as proof of owning a mailbox if the PLATFORM confirmed it (a link sent by the
-- platform's own mail server and used by the mailbox owner), or if an operator explicitly trusts the identity.
-- Before this, a verification could come from redeeming a link a seller generated, or from a link that was delivered through a SELLER'S mail server. Neither proves
-- anything, and the old records do not say which happened, so no historical verification is trusted automatically.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_via text;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='users_email_verified_via_check') THEN
  ALTER TABLE users ADD CONSTRAINT users_email_verified_via_check CHECK(email_verified_via IS NULL OR email_verified_via IN ('platform_mail','operator'));
 END IF;
END $$;
-- 1. Explicitly trusted: platform operators. (The account named by BOOTSTRAP_EMAIL is trusted again at server start, only if it is an administrator.)
UPDATE users u SET email_verified_via='operator' WHERE u.email_verified_at IS NOT NULL AND u.email_verified_via IS NULL AND EXISTS(SELECT 1 FROM platform_operators p WHERE p.user_id=u.id);
-- 2. Everything else that was verified without recorded provenance is withdrawn. People confirm again through the platform's own mail (only matters when
--    REQUIRE_EMAIL_VERIFICATION is on, or when someone claims an existing customer record). Verifications recorded as platform-confirmed after this migration are kept.
UPDATE users SET email_verified_at=NULL WHERE email_verified_at IS NOT NULL AND email_verified_via IS NULL;
-- 3. Links that are still outstanding may have been delivered through a seller's mail server, so whoever received them could set the account's password. Void them all;
--    the person asks for a new link, which is always sent by the platform. (The migration runner applies this file once; running it again only voids links again.)
UPDATE email_verifications SET used_at=now() WHERE used_at IS NULL;
