ALTER TABLE media_servers ADD COLUMN external_server_id text;
ALTER TABLE media_servers ADD COLUMN base_url text;
ALTER TABLE media_servers ADD COLUMN encrypted_api_key text;
ALTER TABLE media_servers ADD COLUMN last_discovery_at timestamptz;
CREATE TABLE discovered_libraries(
 organisation_id uuid NOT NULL,server_id uuid NOT NULL,external_id text NOT NULL,name text NOT NULL,present boolean NOT NULL DEFAULT true,
 PRIMARY KEY(organisation_id,server_id,external_id),FOREIGN KEY(organisation_id,server_id) REFERENCES media_servers(organisation_id,id)
);
CREATE TABLE reseller_profiles(
 organisation_id uuid NOT NULL,seller_id uuid NOT NULL,name text NOT NULL,
 PRIMARY KEY(organisation_id,seller_id),FOREIGN KEY(organisation_id,seller_id) REFERENCES sellers(organisation_id,id)
);
