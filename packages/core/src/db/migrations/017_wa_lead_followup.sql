-- Lead follow-up pauses while the customer is talking with us (instead of stopping for good on any reply).
ALTER TABLE wa.lead_runs ADD COLUMN paused_count integer NOT NULL DEFAULT 0;
