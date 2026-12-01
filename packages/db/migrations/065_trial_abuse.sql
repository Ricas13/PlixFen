-- One trial per person: remember the normalised e-mail of every issued trial so +tag/dot aliases cannot claim another.
ALTER TABLE trial_issuances ADD COLUMN email_key text;
UPDATE trial_issuances t SET email_key=lower(regexp_replace(a.email,'\+[^@]*@','@')) FROM customer_accounts a WHERE (a.organisation_id,a.seller_id,a.id)=(t.organisation_id,t.seller_id,t.customer_id);
CREATE INDEX trial_issuances_email_key ON trial_issuances(organisation_id,seller_id,email_key);
