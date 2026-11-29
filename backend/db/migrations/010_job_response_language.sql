ALTER TABLE swarm_jobs
  ADD COLUMN IF NOT EXISTS response_language text NOT NULL DEFAULT 'en';

ALTER TABLE swarm_jobs DROP CONSTRAINT IF EXISTS swarm_jobs_response_language_check;
ALTER TABLE swarm_jobs ADD CONSTRAINT swarm_jobs_response_language_check
  CHECK (response_language IN ('en', 'zh-CN'));
