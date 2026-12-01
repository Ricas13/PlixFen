-- Platform-level operational alerts (not tenant data). One row per alert key; opened when a check fails, resolved when it passes.
CREATE TABLE ops_alerts(
 key text PRIMARY KEY CHECK(key ~ '^[a-z0-9_:.-]{1,80}$'),severity text NOT NULL CHECK(severity IN ('warning','critical')),title text NOT NULL CHECK(length(title)<=200),detail text NOT NULL DEFAULT '' CHECK(length(detail)<=500),
 state text NOT NULL CHECK(state IN ('open','acknowledged','resolved')),first_seen timestamptz NOT NULL DEFAULT now(),last_seen timestamptz NOT NULL DEFAULT now(),
 notified_at timestamptz,notify_count integer NOT NULL DEFAULT 0,resolved_at timestamptz,acknowledged_by uuid,acknowledged_at timestamptz
);
