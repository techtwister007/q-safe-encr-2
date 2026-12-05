-- Raw webhook bodies kept for diagnosis: everything while a number is in capture mode, and always the bodies we
-- could not fully read (unknown fields, nothing recognised, unparseable). Pruned after 14 days.
ALTER TABLE wa.numbers ADD COLUMN capture_until timestamptz;
CREATE TABLE wa.webhook_captures (
  id bigserial PRIMARY KEY,
  number_id uuid NOT NULL REFERENCES wa.numbers(id) ON DELETE CASCADE,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  received_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL CHECK (reason IN ('capture','unrecognised','new_fields','bad_payload')),
  body text NOT NULL,
  content_type text,
  events integer NOT NULL DEFAULT 0,
  unknown_fields text[] NOT NULL DEFAULT '{}'
);
CREATE INDEX wa_webhook_captures_number ON wa.webhook_captures (number_id, received_at DESC);
ALTER TABLE wa.webhook_captures ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.webhook_captures FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON wa.webhook_captures USING (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id))) WITH CHECK (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id)));
