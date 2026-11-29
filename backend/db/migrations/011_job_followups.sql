CREATE TABLE IF NOT EXISTS swarm_job_followups (
  id bigserial PRIMARY KEY,
  job_id char(64) NOT NULL REFERENCES swarm_jobs(id) ON DELETE CASCADE,
  nonce char(64) NOT NULL,
  client_address text NOT NULL,
  question text NOT NULL CHECK (length(question) BETWEEN 1 AND 2_000),
  answer text,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'completed', 'failed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (job_id, nonce)
);

CREATE INDEX IF NOT EXISTS swarm_job_followups_job_created_idx
  ON swarm_job_followups (job_id, created_at);
