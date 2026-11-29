CREATE TABLE IF NOT EXISTS swarm_agent_events (
  id bigserial PRIMARY KEY,
  job_id char(64) NOT NULL,
  agent_number smallint NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('queued', 'started', 'retrying', 'completed', 'failed')),
  attempt_count smallint NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  detail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (job_id, agent_number) REFERENCES swarm_job_agents(job_id, agent_number) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS swarm_agent_events_job_timeline_idx
  ON swarm_agent_events (job_id, created_at, id);
