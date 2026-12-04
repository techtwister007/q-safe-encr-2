-- Media: compressed variants
ALTER TABLE media_assets ADD COLUMN width integer;
ALTER TABLE media_assets ADD COLUMN height integer;
ALTER TABLE media_assets ADD COLUMN original_size integer;
ALTER TABLE media_assets ADD COLUMN variants jsonb NOT NULL DEFAULT '[]';

-- Rate limits shared by every app instance (fixed window)
CREATE TABLE rate_limits (
  key text PRIMARY KEY,
  n integer NOT NULL,
  reset_at timestamptz NOT NULL
);
CREATE INDEX rate_limits_reset ON rate_limits (reset_at);

-- Background job heartbeats (for health checks / uptime monitoring)
CREATE TABLE job_runs (
  job text PRIMARY KEY,
  last_ok_at timestamptz,
  last_error_at timestamptz,
  last_error text
);

CREATE INDEX ledger_points_by_business ON ledger_entries (business_id, customer_id) WHERE kind = 'points';
