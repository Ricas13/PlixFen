-- (a) A manual grant that repairs a payment points back at that payment, and a payment can be repaired once: enforced by the database.
ALTER TABLE manual_grants ADD COLUMN IF NOT EXISTS source_exception_id uuid;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='manual_grants_source_exception_fk') THEN
  ALTER TABLE manual_grants ADD CONSTRAINT manual_grants_source_exception_fk FOREIGN KEY(organisation_id,seller_id,source_exception_id) REFERENCES payment_exceptions(organisation_id,seller_id,id);
 END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS manual_grants_one_per_exception ON manual_grants(organisation_id,seller_id,source_exception_id) WHERE source_exception_id IS NOT NULL;
-- (b) Distinct machine-readable codes: several different problems can be recorded for one payment (they used to collide on "needs_review").
ALTER TABLE payment_exceptions ADD COLUMN IF NOT EXISTS code text;
UPDATE payment_exceptions SET code=kind WHERE code IS NULL;
-- Code paths name the problem explicitly; a row written without one (a manual repair or an older writer) is labelled with its kind.
CREATE OR REPLACE FUNCTION payment_exceptions_default_code() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.code IS NULL THEN NEW.code:=NEW.kind; END IF; RETURN NEW; END $$;
DROP TRIGGER IF EXISTS payment_exceptions_default_code ON payment_exceptions;
CREATE TRIGGER payment_exceptions_default_code BEFORE INSERT ON payment_exceptions FOR EACH ROW EXECUTE FUNCTION payment_exceptions_default_code();
ALTER TABLE payment_exceptions ALTER COLUMN code SET NOT NULL;
ALTER TABLE payment_exceptions ADD CONSTRAINT payment_exceptions_code_check CHECK(code ~ '^[a-z_]{3,40}$');
DO $$ DECLARE c text; BEGIN
 FOR c IN SELECT conname FROM pg_constraint WHERE conrelid='payment_exceptions'::regclass AND contype='u' AND (SELECT array_agg(a.attname::text ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid=conrelid AND a.attnum=ANY(conkey))=ARRAY['external_payment_id','kind','organisation_id','provider','seller_id']
 LOOP EXECUTE format('ALTER TABLE payment_exceptions DROP CONSTRAINT %I',c); END LOOP;
END $$;
ALTER TABLE payment_exceptions ADD CONSTRAINT payment_exceptions_one_per_problem UNIQUE(organisation_id,seller_id,provider,external_payment_id,kind,code);
