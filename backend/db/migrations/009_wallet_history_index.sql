-- Task history: list a wallet's jobs newest first.
CREATE INDEX IF NOT EXISTS swarm_jobs_client_created_idx ON swarm_jobs (client_address, created_at DESC);
