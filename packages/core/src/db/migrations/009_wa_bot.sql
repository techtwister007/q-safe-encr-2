-- Chatbot (flows as data, versioned), sessions, FAQ, AI receptionist usage and proposals, Login with WhatsApp.
CREATE TABLE wa.flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  version integer NOT NULL,
  status text NOT NULL CHECK (status IN ('draft','published','archived')),
  definition jsonb NOT NULL,
  note text,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  UNIQUE (business_id, version)
);
CREATE TABLE wa.bot_sessions (
  conversation_id uuid PRIMARY KEY REFERENCES wa.conversations(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  flow_version integer,
  node text,
  vars jsonb NOT NULL DEFAULT '{}',
  path text[] NOT NULL DEFAULT '{}',
  started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  nudges integer NOT NULL DEFAULT 0,
  ended_at timestamptz
);
CREATE TABLE wa.faq (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  question text NOT NULL,
  keywords text[] NOT NULL DEFAULT '{}',
  answer text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  hits integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wa.ai_usage (
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  month text NOT NULL,
  calls integer NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  cost_paise integer NOT NULL DEFAULT 0,
  PRIMARY KEY (business_id, month)
);
CREATE TABLE wa.ai_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES wa.conversations(id) ON DELETE CASCADE,
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','declined','escalated','auto_confirmed','expired')),
  expires_at timestamptz NOT NULL,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- review queue: AI conversations handed over or rated badly (quality loop, spec §6.8)
CREATE TABLE wa.ai_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES wa.conversations(id) ON DELETE CASCADE,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','fixed','dismissed')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- Login with WhatsApp: the app shows "LOGIN 4821"; the customer sends it; we reply with a one-tap link.
CREATE TABLE wa.login_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code text NOT NULL,
  poll_hash text NOT NULL,
  phone text,
  link_hash text,
  customer_id uuid REFERENCES customers(id),
  session_token_enc text,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','verified','used','expired')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_login_code ON wa.login_intents (business_id, code) WHERE status = 'waiting';
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['flows','bot_sessions','faq','ai_usage','ai_proposals','ai_reviews','login_intents'] LOOP
    EXECUTE format('ALTER TABLE wa.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE wa.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON wa.%I USING (vs_can(business_id)) WITH CHECK (vs_can(business_id))', t);
  END LOOP;
END $$;
