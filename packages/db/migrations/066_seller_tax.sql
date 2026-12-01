-- Seller tax details for customer receipts. Prices are treated as tax-inclusive; the receipt shows how much of the amount paid was tax.
-- Rates are kept as dated history so changing the rate never rewrites the receipt of an earlier payment.
CREATE TABLE seller_tax_rates(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,
 effective_from timestamptz NOT NULL DEFAULT now(),
 rate_bps integer NOT NULL CHECK(rate_bps BETWEEN 0 AND 10000),
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 30),
 legal_name text CHECK(legal_name IS NULL OR length(legal_name)<=200),
 registration_number text CHECK(registration_number IS NULL OR length(registration_number)<=60),
 set_by uuid NOT NULL,
 PRIMARY KEY(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE INDEX seller_tax_rates_lookup ON seller_tax_rates(organisation_id,seller_id,effective_from DESC);
ALTER TABLE seller_tax_rates ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON seller_tax_rates AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org());
CREATE POLICY system_access ON seller_tax_rates AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
