-- Campaign measurement, growth features (spec §9.3–9.5, §19).
CREATE TABLE wa.holdout_log (
  id bigserial PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  type text NOT NULL,
  campaign_id uuid,
  quarter text NOT NULL,
  held_at timestamptz NOT NULL
);
CREATE INDEX wa_holdout_type ON wa.holdout_log (business_id, type, held_at);
CREATE TABLE wa.suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  kind text NOT NULL,
  summary text NOT NULL,
  impact text,
  cost_paise integer NOT NULL DEFAULT 0,
  action jsonb NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','dismissed','done','expired')),
  approval_id uuid,
  week text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  UNIQUE (business_id, kind, week)
);
CREATE TABLE wa.approval_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  approval_id uuid NOT NULL REFERENCES approvals(id) ON DELETE CASCADE,
  phone text NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wa.gift_vouchers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  buyer_phone text NOT NULL,
  buyer_name text,
  recipient_phone text NOT NULL,
  recipient_name text,
  amount_paise integer NOT NULL,
  message text,
  paid boolean NOT NULL DEFAULT false,
  promotional boolean NOT NULL DEFAULT false,
  offer_id uuid REFERENCES offers(id),
  status text NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN ('awaiting_payment','sent','redeemed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);
CREATE TABLE wa.stylist_credits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  staff_id uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  booking_id uuid REFERENCES bookings(id) ON DELETE SET NULL,
  customer_id uuid REFERENCES customers(id) ON DELETE SET NULL,
  new_customer boolean NOT NULL DEFAULT false,
  bonus_paise integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (booking_id)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['holdout_log','suggestions','approval_tokens','gift_vouchers','stylist_credits'] LOOP
    EXECUTE format('ALTER TABLE wa.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE wa.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON wa.%I USING (vs_can(business_id)) WITH CHECK (vs_can(business_id))', t);
  END LOOP;
END $$;
