-- Settings that follow a signed-in wallet across devices (for now: spending caps).
CREATE TABLE IF NOT EXISTS swarm_wallet_settings (
  wallet text PRIMARY KEY CHECK (wallet ~ '^0x[0-9a-f]{40}$'),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
