CREATE TABLE IF NOT EXISTS asset_certificates (
  asset_id UUID PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  asset_url TEXT NOT NULL,
  hostname TEXT NOT NULL,
  hostname_matches BOOLEAN NOT NULL,
  valid_from TIMESTAMPTZ NOT NULL,
  valid_until TIMESTAMPTZ NOT NULL,
  fingerprint TEXT NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
