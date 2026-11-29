ALTER TABLE swarm_jobs ADD COLUMN IF NOT EXISTS work_items jsonb;
ALTER TABLE swarm_job_agents ADD COLUMN IF NOT EXISTS assigned_item text;

ALTER TABLE swarm_jobs DROP CONSTRAINT IF EXISTS swarm_jobs_work_items_match_agent_count;
ALTER TABLE swarm_jobs ADD CONSTRAINT swarm_jobs_work_items_match_agent_count
  CHECK (
    work_items IS NULL OR CASE
      WHEN jsonb_typeof(work_items) = 'array' THEN jsonb_array_length(work_items) = agent_count
      ELSE false
    END
  );
