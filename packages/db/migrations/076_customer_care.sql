-- Problem reports from customers, service notices, and refer-a-friend.
CREATE TABLE problem_reports(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,customer_id uuid NOT NULL,
 topic text NOT NULL CHECK(topic IN ('playback','sign_in','payment','quality','missing','other')),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','answered','closed')),
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),closed_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id)
);
CREATE INDEX problem_reports_waiting ON problem_reports(organisation_id,seller_id,state,updated_at DESC);
CREATE INDEX problem_reports_customer ON problem_reports(organisation_id,seller_id,customer_id,created_at DESC);
CREATE TABLE problem_messages(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,report_id uuid NOT NULL,author text NOT NULL CHECK(author IN ('customer','staff')),
 user_id uuid,message text NOT NULL CHECK(char_length(message) BETWEEN 1 AND 2000),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id,report_id) REFERENCES problem_reports(organisation_id,seller_id,id) ON DELETE CASCADE
);
CREATE INDEX problem_messages_thread ON problem_messages(organisation_id,seller_id,report_id,created_at);
-- The inbox shows a short line; the email for the same event may carry the full reply.
ALTER TABLE inbox_notifications ADD COLUMN email_text text CHECK(email_text IS NULL OR char_length(email_text)<=3000);
CREATE TABLE service_notices(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,server_id uuid,message text NOT NULL CHECK(char_length(message) BETWEEN 1 AND 300),
 created_by uuid,created_at timestamptz NOT NULL DEFAULT now(),ends_at timestamptz,ended_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id),
 FOREIGN KEY(organisation_id,server_id) REFERENCES media_servers(organisation_id,id),CHECK(ends_at IS NULL OR ends_at>created_at)
);
CREATE INDEX service_notices_live ON service_notices(organisation_id,seller_id,created_at DESC) WHERE ended_at IS NULL;
CREATE TABLE referral_settings(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,enabled boolean NOT NULL DEFAULT false,
 referrer_days integer NOT NULL DEFAULT 7 CHECK(referrer_days BETWEEN 0 AND 90),friend_days integer NOT NULL DEFAULT 7 CHECK(friend_days BETWEEN 0 AND 90),
 wait_days integer NOT NULL DEFAULT 3 CHECK(wait_days BETWEEN 0 AND 60),monthly_limit integer NOT NULL DEFAULT 10 CHECK(monthly_limit BETWEEN 1 AND 100),
 updated_at timestamptz NOT NULL DEFAULT now(),CHECK(referrer_days+friend_days>0),
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE TABLE referral_codes(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,customer_id uuid NOT NULL,code text NOT NULL UNIQUE CHECK(code ~ '^[a-z0-9]{10}$'),created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,customer_id),FOREIGN KEY(organisation_id,seller_id,customer_id) REFERENCES customer_accounts(organisation_id,seller_id,id)
);
-- One row per invited friend. The days promised are fixed when the friend signs up, so changing the offer later does not change what people were told.
-- A side is finished once its *_done_at is set (a side promised 0 days is finished from the start); a grant that has to wait keeps the row in 'earned'.
CREATE TABLE referrals(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,referrer_id uuid NOT NULL,friend_id uuid NOT NULL,
 state text NOT NULL DEFAULT 'waiting' CHECK(state IN ('review','waiting','earned','done','refused')),reason text CHECK(reason IS NULL OR reason IN ('same_network','staff','refunded')),
 referrer_days integer NOT NULL CHECK(referrer_days BETWEEN 0 AND 90),friend_days integer NOT NULL CHECK(friend_days BETWEEN 0 AND 90),wait_days integer NOT NULL CHECK(wait_days BETWEEN 0 AND 60),
 created_at timestamptz NOT NULL DEFAULT now(),earned_at timestamptz,referrer_done_at timestamptz,friend_done_at timestamptz,tried_at timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,friend_id),CHECK(referrer_id<>friend_id),
 FOREIGN KEY(organisation_id,seller_id,referrer_id) REFERENCES customer_accounts(organisation_id,seller_id,id),
 FOREIGN KEY(organisation_id,seller_id,friend_id) REFERENCES customer_accounts(organisation_id,seller_id,id)
);
CREATE INDEX referrals_open ON referrals(state,created_at) WHERE state IN ('waiting','earned');
CREATE INDEX referrals_referrer ON referrals(organisation_id,seller_id,referrer_id,created_at DESC);
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['problem_reports','problem_messages','service_notices','referral_settings','referral_codes','referrals'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY tenant_isolation ON %I AS PERMISSIVE FOR ALL TO plixfen_runtime USING (organisation_id = app_org()) WITH CHECK (organisation_id = app_org())',t);
 EXECUTE format('CREATE POLICY system_access ON %I AS PERMISSIVE FOR ALL TO plixfen_system USING (true) WITH CHECK (true)',t);
END LOOP; END $$;
