ALTER TABLE swarm_jobs DROP CONSTRAINT IF EXISTS swarm_jobs_status_check;
ALTER TABLE swarm_jobs ADD CONSTRAINT swarm_jobs_status_check
  CHECK (status IN ('payment_pending', 'queued', 'running', 'completed', 'failed', 'settlement_ready', 'payout_pending', 'settlement_pending', 'payout_failed', 'settled'));

ALTER TABLE swarm_payouts ADD COLUMN IF NOT EXISTS abandoned_hashes text[] NOT NULL DEFAULT '{}';
ALTER TABLE swarm_payouts ADD COLUMN IF NOT EXISTS retry_signature text;

UPDATE swarm_jobs j SET status = 'payout_failed', error_code = coalesce(p.error_code, 'payout_failed_operator_action_required'), updated_at = now()
FROM swarm_payouts p
WHERE p.job_id = j.id AND p.status = 'failed' AND j.status IN ('payout_pending', 'settlement_pending');

CREATE TABLE IF NOT EXISTS swarm_payout_job_locks (
  job_id char(64) PRIMARY KEY REFERENCES swarm_jobs(id) ON DELETE CASCADE,
  lock_token text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS swarm_monitor_state (
  monitor_name text PRIMARY KEY,
  last_block bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
