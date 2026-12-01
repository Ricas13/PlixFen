CREATE TABLE platform_billing_rates(
 organisation_id uuid NOT NULL REFERENCES organisations(id),period_start date NOT NULL,period_end date NOT NULL,
 currency text NOT NULL CHECK(currency IN ('GBP','USD','EUR')),base_minor bigint NOT NULL CHECK(base_minor>=0),customer_minor bigint NOT NULL CHECK(customer_minor>=0),
 basis text NOT NULL CHECK(basis IN ('peak','daily_average')),configured_by uuid NOT NULL REFERENCES platform_operators(user_id),configured_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,period_start),CHECK(period_end>period_start),CHECK(period_end=(date_trunc('month',period_start::timestamp)+interval '1 month')::date)
);
CREATE UNIQUE INDEX platform_rate_one_month ON platform_billing_rates(organisation_id,(date_trunc('month',period_start::timestamp)));
CREATE TABLE platform_billing_statements(
 organisation_id uuid NOT NULL,period_start date NOT NULL,id uuid NOT NULL,period_end date NOT NULL,currency text NOT NULL,
 basis text NOT NULL,base_minor bigint NOT NULL,customer_minor bigint NOT NULL,active_sum bigint NOT NULL,active_peak integer NOT NULL,days integer NOT NULL,total_minor bigint NOT NULL CHECK(total_minor>=0),
 state text NOT NULL DEFAULT 'draft' CHECK(state IN ('draft','published')),created_at timestamptz NOT NULL DEFAULT now(),published_at timestamptz,published_by uuid REFERENCES platform_operators(user_id),
 PRIMARY KEY(organisation_id,period_start),UNIQUE(id),FOREIGN KEY(organisation_id,period_start) REFERENCES platform_billing_rates(organisation_id,period_start)
);
