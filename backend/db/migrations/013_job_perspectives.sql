ALTER TABLE swarm_jobs
  ADD COLUMN IF NOT EXISTS perspective_mode text
  CHECK (perspective_mode IS NULL OR perspective_mode IN ('diverse'));

ALTER TABLE swarm_job_agents
  ADD COLUMN IF NOT EXISTS perspective text
  CHECK (perspective IS NULL OR perspective IN ('investor', 'skeptic', 'user'));
