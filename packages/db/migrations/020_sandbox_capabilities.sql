CREATE TABLE sandbox_capability_attestations(
 organisation_id uuid NOT NULL,server_id uuid NOT NULL,actor_id uuid NOT NULL REFERENCES users(id),note text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL,
 PRIMARY KEY(organisation_id,server_id),FOREIGN KEY(organisation_id,server_id) REFERENCES media_servers(organisation_id,id)
);
