CREATE TABLE platform_operators(user_id uuid PRIMARY KEY REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE account_invitations DROP CONSTRAINT account_invitations_role_check;
ALTER TABLE account_invitations ADD CONSTRAINT account_invitations_role_check CHECK(role IN ('admin','reseller','customer'));
CREATE TABLE platform_usage_daily(organisation_id uuid NOT NULL REFERENCES organisations(id),day date NOT NULL,active_paid_customers integer NOT NULL CHECK(active_paid_customers>=0),measured_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(organisation_id,day));
CREATE TABLE user_totp(user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,secret_box text NOT NULL,last_counter bigint NOT NULL,enabled_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE user_totp_setup(user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,secret_box text NOT NULL,expires_at timestamptz NOT NULL);
CREATE TABLE user_recovery_codes(user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,code_hash text NOT NULL,used_at timestamptz,PRIMARY KEY(user_id,code_hash));
