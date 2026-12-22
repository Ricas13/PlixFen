-- One LIVE invoice per statement. A voided invoice keeps its number for ever, and a corrected one may be issued in its place.
ALTER TABLE platform_invoices DROP CONSTRAINT IF EXISTS platform_invoices_statement_id_key;
CREATE UNIQUE INDEX platform_invoice_one_live ON platform_invoices(statement_id) WHERE state<>'void';
