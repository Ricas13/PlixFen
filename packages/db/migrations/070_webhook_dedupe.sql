-- One delivery per logical event and endpoint: re-reading the same activity after a crash must not queue it twice under a new id.
ALTER TABLE webhook_deliveries ADD COLUMN source_key text CHECK(source_key IS NULL OR length(source_key)<=80);
CREATE UNIQUE INDEX webhook_deliveries_source ON webhook_deliveries(organisation_id,seller_id,endpoint_id,source_key) WHERE source_key IS NOT NULL;
