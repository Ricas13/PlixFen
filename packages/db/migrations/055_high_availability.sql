-- Multi-server support. rate_limits makes login/reset/registration throttles shared by every node (they used to live in each
-- process's memory, multiplying an attacker's allowance by the number of servers). key_fingerprints lets nodes detect that they were
-- started with different encryption keys (which would otherwise make stored credentials silently undecryptable on some nodes).
CREATE TABLE rate_limits(key text PRIMARY KEY CHECK(length(key)<=120),count integer NOT NULL,until timestamptz NOT NULL);
CREATE INDEX rate_limits_until ON rate_limits(until);
CREATE TABLE key_fingerprints(name text PRIMARY KEY CHECK(name IN ('media','auth')),fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{16}$'),set_at timestamptz NOT NULL DEFAULT now());
