-- WhatsApp engine, step 1: numbers, conversations, messages (which double as the send queue), inbound log, prices.
-- Engine tables live in their own schema `wa`. Every row that belongs to a salon carries business_id and is
-- row-level secured exactly like core tables.

-- Fix: agency admins could not save agency settings when the database owner role is not a superuser
-- (FORCE ROW LEVEL SECURITY applies to the owner too, and only platform context may write agencies).
CREATE OR REPLACE FUNCTION vs_set_agency_settings(aid uuid, patch jsonb) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE prev text := current_setting('app.platform', true); ok boolean;
BEGIN
  IF NOT vs_can_agency(aid) THEN RAISE EXCEPTION 'not allowed'; END IF;
  PERFORM set_config('app.platform', 'on', true);
  UPDATE agencies SET settings = settings || patch WHERE id = aid;
  ok := FOUND;
  PERFORM set_config('app.platform', coalesce(prev, 'off'), true);
  RETURN ok;
END $$;
REVOKE ALL ON FUNCTION vs_set_agency_settings(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vs_set_agency_settings(uuid, jsonb) TO vs_app;

-- Same root cause for the agency alert number lookup used by public pages.
CREATE OR REPLACE FUNCTION vs_agency_alert_phone(bid uuid) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS $$
DECLARE prev text := current_setting('app.platform', true); p text;
BEGIN
  PERFORM set_config('app.platform', 'on', true);
  SELECT nullif(a.settings->>'alert_phone', '') INTO p FROM businesses b JOIN agencies a ON a.id = b.agency_id WHERE b.id = bid;
  PERFORM set_config('app.platform', coalesce(prev, 'off'), true);
  RETURN p;
END $$;
REVOKE ALL ON FUNCTION vs_agency_alert_phone(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vs_agency_alert_phone(uuid) TO vs_app;

CREATE SCHEMA IF NOT EXISTS wa;

-- A WhatsApp number we send from. Mode A shared numbers have no business (VectorScale's own); Mode B numbers belong to one salon.
-- The provider API key is never stored here: api_key_ref names an environment variable (or secret) that holds it.
CREATE TABLE wa.numbers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('A','B')),
  provider text NOT NULL DEFAULT 'fake' CHECK (provider IN ('fake','chatsync')),
  display_phone text NOT NULL,
  phone_number_id text NOT NULL,
  account text,
  api_key_ref text,
  coexistence boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('pending','connected','disconnected')),
  quality text NOT NULL DEFAULT 'UNKNOWN' CHECK (quality IN ('GREEN','YELLOW','RED','UNKNOWN')),
  tier text,
  per_minute integer NOT NULL DEFAULT 600,
  warmup_started_at timestamptz,
  health jsonb NOT NULL DEFAULT '{}',
  webhook_secret_ref text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, phone_number_id)
);
CREATE UNIQUE INDEX wa_numbers_one_own ON wa.numbers (business_id) WHERE business_id IS NOT NULL AND status <> 'disconnected';

-- One conversation per salon and customer phone (on the shared number a phone can talk to several salons).
CREATE TABLE wa.conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  number_id uuid REFERENCES wa.numbers(id),
  phone text NOT NULL,
  name text,
  customer_id uuid REFERENCES customers(id),
  lead_id uuid REFERENCES leads(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  window_expires_at timestamptz,
  window_kind text,
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  awaiting_reply_since timestamptz,
  first_response_at timestamptz,
  unread integer NOT NULL DEFAULT 0,
  bot_paused_until timestamptz,
  bot_paused_reason text,
  assigned_user_id uuid REFERENCES users(id),
  lock_user_id uuid REFERENCES users(id),
  lock_until timestamptz,
  labels text[] NOT NULL DEFAULT '{}',
  private boolean NOT NULL DEFAULT false,
  blocked boolean NOT NULL DEFAULT false,
  not_on_whatsapp boolean NOT NULL DEFAULT false,
  source text,
  source_detail jsonb NOT NULL DEFAULT '{}',
  alerted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, phone)
);
CREATE INDEX wa_conversations_recent ON wa.conversations (business_id, last_inbound_at DESC NULLS LAST);

-- Every message in or out. Outgoing rows with status 'queued' are the send queue.
CREATE TABLE wa.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  conversation_id uuid NOT NULL REFERENCES wa.conversations(id) ON DELETE CASCADE,
  number_id uuid REFERENCES wa.numbers(id),
  direction text NOT NULL CHECK (direction IN ('in','out','note')),
  source text NOT NULL CHECK (source IN ('customer','bot','ai','staff','phone','system','journey','campaign','agent')),
  kind text NOT NULL DEFAULT 'text',
  body text,
  payload jsonb NOT NULL DEFAULT '{}',
  category text CHECK (category IN ('service','utility','marketing','authentication')),
  template_name text,
  priority integer NOT NULL DEFAULT 2,
  status text NOT NULL CHECK (status IN ('received','queued','sending','sent','delivered','read','failed','dead','cancelled')),
  provider_message_id text,
  reply_to_provider_id text,
  cost_paise integer NOT NULL DEFAULT 0,
  outbox_id uuid REFERENCES message_requests(id) ON DELETE SET NULL,
  type text,
  campaign_id uuid,
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz,
  error_code text,
  error text,
  sent_by jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  status_checked_at timestamptz
);
CREATE INDEX wa_messages_conv ON wa.messages (conversation_id, created_at);
CREATE INDEX wa_messages_queue ON wa.messages (priority, next_attempt_at) WHERE status = 'queued';
CREATE UNIQUE INDEX wa_messages_provider_id ON wa.messages (number_id, provider_message_id) WHERE provider_message_id IS NOT NULL;
CREATE INDEX wa_messages_business_month ON wa.messages (business_id, created_at);

-- Raw inbound events (webhook or poller), de-duplicated per number by the provider's event id.
CREATE TABLE wa.inbound_log (
  id bigserial PRIMARY KEY,
  number_id uuid NOT NULL REFERENCES wa.numbers(id) ON DELETE CASCADE,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  event_id text NOT NULL,
  kind text NOT NULL,
  phone text,
  event jsonb NOT NULL,
  source text NOT NULL DEFAULT 'webhook',
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  error text,
  UNIQUE (number_id, event_id)
);
CREATE INDEX wa_inbound_pending ON wa.inbound_log (id) WHERE processed_at IS NULL;

-- Shared (Mode A) number: a customer who belongs to several salons is asked which one they mean.
CREATE TABLE wa.shared_routing (
  number_id uuid NOT NULL REFERENCES wa.numbers(id) ON DELETE CASCADE,
  phone text NOT NULL,
  options uuid[] NOT NULL,
  pending_text text,
  purpose text NOT NULL DEFAULT 'route',
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (number_id, phone)
);

-- What Meta charges per message category (paise), kept current by VectorScale.
CREATE TABLE wa.price_table (
  category text PRIMARY KEY,
  paise integer NOT NULL,
  free_in_window boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO wa.price_table (category, paise, free_in_window) VALUES
  ('service', 0, true), ('utility', 12, true), ('authentication', 12, false), ('marketing', 86, false);

-- Template library: one row per versioned template (names carry the version, because ChatSync has no edit).
-- business_id NULL = VectorScale's library; a salon row is a per-salon wording override (its own template name).
CREATE TABLE wa.templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  key text NOT NULL,
  variant text NOT NULL DEFAULT 'B' CHECK (variant IN ('A','B')),
  ab text,
  version integer NOT NULL DEFAULT 1,
  name text NOT NULL UNIQUE,
  category text NOT NULL CHECK (category IN ('MARKETING','UTILITY','AUTHENTICATION')),
  language text NOT NULL DEFAULT 'en',
  header_text text,
  body text NOT NULL,
  footer text,
  buttons jsonb NOT NULL DEFAULT '[]',
  variables text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','retired')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX wa_templates_key ON wa.templates (key, variant, status);

-- A template submitted to one number, with its approval status.
CREATE TABLE wa.template_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES wa.templates(id) ON DELETE CASCADE,
  number_id uuid NOT NULL REFERENCES wa.numbers(id) ON DELETE CASCADE,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  provider_id text,
  meta_id text,
  variable_order text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'SUBMITTED',
  quality text NOT NULL DEFAULT 'UNKNOWN',
  rejected_reason text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  UNIQUE (template_id, number_id)
);

-- RLS
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['conversations','messages'] LOOP
    EXECUTE format('ALTER TABLE wa.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE wa.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON wa.%I USING (vs_can(business_id)) WITH CHECK (vs_can(business_id))', t);
  END LOOP;
END $$;
ALTER TABLE wa.numbers ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.numbers FORCE ROW LEVEL SECURITY;
CREATE POLICY read ON wa.numbers FOR SELECT USING (business_id IS NULL OR vs_can(business_id));
CREATE POLICY write ON wa.numbers FOR ALL USING (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id))) WITH CHECK (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id)));
ALTER TABLE wa.inbound_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.inbound_log FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON wa.inbound_log USING (vs_platform() OR vs_can(business_id)) WITH CHECK (vs_platform() OR vs_can(business_id));
ALTER TABLE wa.shared_routing ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.shared_routing FORCE ROW LEVEL SECURITY;
CREATE POLICY platform ON wa.shared_routing USING (vs_platform()) WITH CHECK (vs_platform());
ALTER TABLE wa.price_table ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.price_table FORCE ROW LEVEL SECURITY;
CREATE POLICY read_all ON wa.price_table FOR SELECT USING (true);
CREATE POLICY write_platform ON wa.price_table FOR ALL USING (vs_platform()) WITH CHECK (vs_platform());
ALTER TABLE wa.templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.templates FORCE ROW LEVEL SECURITY;
CREATE POLICY read ON wa.templates FOR SELECT USING (business_id IS NULL OR vs_can(business_id));
CREATE POLICY write ON wa.templates FOR ALL USING (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id))) WITH CHECK (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id)));
ALTER TABLE wa.template_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.template_submissions FORCE ROW LEVEL SECURITY;
CREATE POLICY read ON wa.template_submissions FOR SELECT USING (business_id IS NULL OR vs_can(business_id));
CREATE POLICY write ON wa.template_submissions FOR ALL USING (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id))) WITH CHECK (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id)));
