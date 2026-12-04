-- Lead management (spec §8): full pipeline stages, assignee, next follow-up, score, source detail, value.
ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_status_check;
ALTER TABLE leads ADD CONSTRAINT leads_status_check CHECK (status IN ('new','contacted','qualified','booked','visited','lost'));
ALTER TABLE leads ADD COLUMN assignee_user_id uuid REFERENCES users(id);
ALTER TABLE leads ADD COLUMN next_followup_at timestamptz;
ALTER TABLE leads ADD COLUMN score integer NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN source_detail jsonb NOT NULL DEFAULT '{}';
ALTER TABLE leads ADD COLUMN high_value boolean NOT NULL DEFAULT false;
ALTER TABLE leads ADD COLUMN sla_due_at timestamptz;
ALTER TABLE leads ADD COLUMN visited_at timestamptz;
ALTER TABLE leads ADD COLUMN revenue_paise bigint NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN event_date date;

-- Follow-up sequences: steps as data per salon; one run per lead.
CREATE TABLE wa.lead_sequences (
  business_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  steps jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wa.lead_runs (
  lead_id uuid PRIMARY KEY REFERENCES leads(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES wa.conversations(id) ON DELETE SET NULL,
  step integer NOT NULL DEFAULT 0,
  started_at timestamptz NOT NULL,
  next_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','stopped','done')),
  stop_reason text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_lead_runs_due ON wa.lead_runs (next_at) WHERE status = 'active';
-- Ad spend per source per month (entered by the agency) → cost per lead, cost per booking, ROAS.
CREATE TABLE wa.ad_spend (
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  month text NOT NULL,
  source text NOT NULL,
  spend_paise bigint NOT NULL,
  PRIMARY KEY (business_id, month, source)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead_sequences','lead_runs','ad_spend'] LOOP
    EXECUTE format('ALTER TABLE wa.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE wa.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON wa.%I USING (vs_can(business_id)) WITH CHECK (vs_can(business_id))', t);
  END LOOP;
END $$;
