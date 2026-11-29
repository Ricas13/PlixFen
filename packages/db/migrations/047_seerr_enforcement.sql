ALTER TABLE seerr_instances
 ADD COLUMN enforce boolean NOT NULL DEFAULT false,
 ADD COLUMN movie_quota_limit integer CHECK(movie_quota_limit IS NULL OR movie_quota_limit BETWEEN 0 AND 100000),
 ADD COLUMN movie_quota_days integer CHECK(movie_quota_days IS NULL OR movie_quota_days BETWEEN 1 AND 365),
 ADD COLUMN tv_quota_limit integer CHECK(tv_quota_limit IS NULL OR tv_quota_limit BETWEEN 0 AND 100000),
 ADD COLUMN tv_quota_days integer CHECK(tv_quota_days IS NULL OR tv_quota_days BETWEEN 1 AND 365);
ALTER TABLE seerr_account_observations
 ADD COLUMN desired_permissions integer CHECK(desired_permissions IN (0,32)),
 ADD COLUMN enforcement_state text CHECK(enforcement_state IN ('in_sync','applied','failed','protected')),
 ADD COLUMN enforced_at timestamptz;
