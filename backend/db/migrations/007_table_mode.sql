-- Structured table mode: the requested rows and columns, or NULL for a written answer.
ALTER TABLE swarm_jobs ADD COLUMN IF NOT EXISTS output_format jsonb;
