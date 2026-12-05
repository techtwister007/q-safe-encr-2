-- "To call" list for reception: people who need a phone call even after messaging. One open card per person
-- (reasons accumulate), worked top-down by priority and due time, closed with a one-tap outcome.
CREATE TABLE wa.call_tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  phone text NOT NULL,
  name text,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  conversation_id uuid REFERENCES wa.conversations(id) ON DELETE SET NULL,
  reasons text[] NOT NULL DEFAULT '{}',
  detail text,
  priority integer NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),
  due_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','done','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  outcome text CHECK (outcome IN ('booked','callback','not_interested','no_answer','wrong_number','booked_self','closed')),
  outcome_reason text,
  note text,
  last_called_at timestamptz,
  done_at timestamptz,
  done_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX wa_call_tasks_open ON wa.call_tasks (business_id, phone) WHERE status = 'open';
CREATE INDEX wa_call_tasks_list ON wa.call_tasks (business_id, status, priority, due_at);
ALTER TABLE wa.call_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.call_tasks FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON wa.call_tasks USING (vs_can(business_id)) WITH CHECK (vs_can(business_id));
