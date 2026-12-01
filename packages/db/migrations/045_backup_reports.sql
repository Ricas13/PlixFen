-- Backup outcomes reported by scripts/backup-offsite.sh. Platform-level; contains no secrets.
CREATE TABLE backup_reports(
 id bigserial PRIMARY KEY,finished_at timestamptz NOT NULL DEFAULT now(),ok boolean NOT NULL,archive_name text,detail text CHECK(detail IS NULL OR char_length(detail)<=300)
);
CREATE INDEX backup_reports_recent ON backup_reports(finished_at DESC);
