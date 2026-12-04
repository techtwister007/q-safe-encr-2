-- Customer app: WhatsApp-OTP login, live slot booking, public staff profiles, per-item photos.

ALTER TABLE staff ADD COLUMN photo_url text;
ALTER TABLE staff ADD COLUMN bio text;
ALTER TABLE staff ADD COLUMN specialities text[] NOT NULL DEFAULT '{}';
-- services this person does (NULL = all services)
ALTER TABLE staff ADD COLUMN service_ids uuid[];

ALTER TABLE catalogue_items ADD COLUMN photo_url text;
ALTER TABLE catalogue_categories ADD COLUMN icon text;

-- extra facts about a booking made by the customer (offer code, payment preference, price quote)
ALTER TABLE bookings ADD COLUMN meta jsonb NOT NULL DEFAULT '{}';
CREATE INDEX booking_lines_staff_start ON booking_lines (staff_id, start_at);

CREATE TABLE customer_otps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  phone text NOT NULL,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_otps_lookup ON customer_otps (business_id, phone, created_at DESC);

CREATE TABLE customer_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz
);
CREATE INDEX customer_sessions_customer ON customer_sessions (customer_id);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer_otps','customer_sessions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (vs_can(business_id)) WITH CHECK (vs_can(business_id))', t);
  END LOOP;
END $$;
