ALTER TABLE reseller_agreements ADD COLUMN manual_suspended_at timestamptz;
ALTER TABLE reseller_agreements ADD COLUMN manual_suspension_reason text;
