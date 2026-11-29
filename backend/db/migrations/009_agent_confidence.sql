ALTER TABLE swarm_job_agents ADD COLUMN IF NOT EXISTS confidence text;

ALTER TABLE swarm_job_agents DROP CONSTRAINT IF EXISTS swarm_job_agents_confidence_check;
ALTER TABLE swarm_job_agents ADD CONSTRAINT swarm_job_agents_confidence_check
  CHECK (confidence IS NULL OR confidence IN ('high', 'medium', 'low'));
