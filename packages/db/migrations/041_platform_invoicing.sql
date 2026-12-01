CREATE TABLE platform_tax_config(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 legal_name text NOT NULL,address text NOT NULL,registration_number text,tax_mode text NOT NULL CHECK(tax_mode IN ('none','exclusive_rate')),
 tax_rate_bps integer NOT NULL DEFAULT 0 CHECK(tax_rate_bps BETWEEN 0 AND 10000),tax_label text NOT NULL DEFAULT 'Tax',tax_exempt_reason text,
 invoice_prefix text NOT NULL CHECK(invoice_prefix ~ '^[A-Z0-9-]{2,12}$'),payment_terms_days integer NOT NULL DEFAULT 14 CHECK(payment_terms_days BETWEEN 0 AND 120),
 payment_instructions text NOT NULL DEFAULT '',updated_by uuid NOT NULL REFERENCES platform_operators(user_id),updated_at timestamptz NOT NULL DEFAULT now(),
 verified_by uuid REFERENCES platform_operators(user_id),verified_at timestamptz,verified_fingerprint text,
 CHECK((tax_mode='none' AND tax_rate_bps=0 AND coalesce(tax_exempt_reason,'')<>'') OR (tax_mode='exclusive_rate' AND tax_rate_bps>0 AND coalesce(registration_number,'')<>''))
);
CREATE SEQUENCE platform_invoice_seq;
CREATE TABLE platform_invoices(
 organisation_id uuid NOT NULL REFERENCES organisations(id),id uuid NOT NULL,statement_id uuid NOT NULL UNIQUE REFERENCES platform_billing_statements(id),
 number text NOT NULL UNIQUE,currency text NOT NULL,subtotal_minor bigint NOT NULL CHECK(subtotal_minor>=0),tax_minor bigint NOT NULL CHECK(tax_minor>=0),total_minor bigint NOT NULL CHECK(total_minor=subtotal_minor+tax_minor),
 tax_rate_bps integer NOT NULL,tax_label text NOT NULL,issuer jsonb NOT NULL,recipient_name text NOT NULL,period_start date NOT NULL,period_end date NOT NULL,
 issued_at timestamptz NOT NULL DEFAULT now(),due_at timestamptz NOT NULL,state text NOT NULL DEFAULT 'issued' CHECK(state IN ('issued','past_due','paid','void')),
 paid_at timestamptz,paid_reference text,voided_at timestamptz,void_reason text,payment_instructions text NOT NULL DEFAULT '',
 PRIMARY KEY(organisation_id,id),UNIQUE(id)
);
CREATE FUNCTION platform_invoice_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'platform_invoice_immutable'; END IF;
 IF NEW.number<>OLD.number OR NEW.currency<>OLD.currency OR NEW.subtotal_minor<>OLD.subtotal_minor OR NEW.tax_minor<>OLD.tax_minor OR NEW.total_minor<>OLD.total_minor OR NEW.tax_rate_bps<>OLD.tax_rate_bps OR NEW.issuer<>OLD.issuer OR NEW.recipient_name<>OLD.recipient_name OR NEW.statement_id<>OLD.statement_id OR NEW.issued_at<>OLD.issued_at THEN RAISE EXCEPTION 'platform_invoice_immutable'; END IF;
 IF OLD.state IN ('paid','void') AND NEW.state<>OLD.state THEN RAISE EXCEPTION 'platform_invoice_final'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER platform_invoice_guard BEFORE UPDATE OR DELETE ON platform_invoices FOR EACH ROW EXECUTE FUNCTION platform_invoice_immutable();
CREATE TABLE platform_tenant_policy(
 organisation_id uuid PRIMARY KEY REFERENCES organisations(id),grace_days integer NOT NULL DEFAULT 14 CHECK(grace_days BETWEEN 0 AND 180),auto_suspend boolean NOT NULL DEFAULT false,updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE organisations ADD COLUMN billing_suspended_at timestamptz,ADD COLUMN billing_suspension_reason text CHECK(billing_suspension_reason IN ('nonpayment_auto','manual'));
ALTER TABLE platform_invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON platform_invoices AS PERMISSIVE FOR SELECT TO plixfen_runtime USING (organisation_id = app_org());
CREATE POLICY system_access ON platform_invoices AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true);
