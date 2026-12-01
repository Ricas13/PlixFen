-- Where an e-mail verification came from. A verification only counts as proof of owning a mailbox if the PLATFORM confirmed it (a link sent by the
-- platform's own mail server). Before this, redeeming a link that a seller generated and handed over also marked the identity verified, which proves nothing.
-- Safe to run more than once.
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_via text;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='users_email_verified_via_check') THEN
  ALTER TABLE users ADD CONSTRAINT users_email_verified_via_check CHECK(email_verified_via IS NULL OR email_verified_via IN ('platform_mail','legacy','operator'));
 END IF;
END $$;
-- 1. Verified through a platform-sent link that was actually used: proven.
UPDATE users u SET email_verified_via='platform_mail' WHERE email_verified_at IS NOT NULL AND email_verified_via IS NULL AND EXISTS(SELECT 1 FROM email_verifications v WHERE v.user_id=u.id AND v.used_at IS NOT NULL);
-- 2. Verified only because the person redeemed an invitation link (the seller generated and delivered it): not proven, so the verification is withdrawn.
--    Effect: such a person confirms their address through the platform's mail before buying (when REQUIRE_EMAIL_VERIFICATION is on) or before claiming an existing customer record.
UPDATE users u SET email_verified_at=NULL WHERE email_verified_at IS NOT NULL AND email_verified_via IS NULL AND EXISTS(SELECT 1 FROM audit_events a WHERE a.actor_id=u.id AND a.action='invitation.redeemed');
-- 3. Anything else that was verified before provenance existed (for example the account created from BOOTSTRAP_EMAIL, or accounts that pre-date verification) is kept and labelled.
UPDATE users SET email_verified_via='legacy' WHERE email_verified_at IS NOT NULL AND email_verified_via IS NULL;
