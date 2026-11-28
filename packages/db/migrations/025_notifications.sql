CREATE TABLE notification_channels(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('discord','telegram')),credential_box text NOT NULL,
 enabled boolean NOT NULL DEFAULT true,revision integer NOT NULL DEFAULT 1,configured_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,kind),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
CREATE TABLE notification_outbox(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,id uuid NOT NULL,channel_id uuid NOT NULL,channel_revision integer NOT NULL,event_key text NOT NULL,message text NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','sent','needs_review','cancelled')),created_at timestamptz NOT NULL DEFAULT now(),sent_at timestamptz,lease_until timestamptz,
 PRIMARY KEY(organisation_id,seller_id,id),UNIQUE(organisation_id,seller_id,channel_id,channel_revision,event_key),FOREIGN KEY(organisation_id,seller_id,channel_id) REFERENCES notification_channels(organisation_id,seller_id,id)
);
CREATE INDEX notification_due ON notification_outbox(state,created_at);
