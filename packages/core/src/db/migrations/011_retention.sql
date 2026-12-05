-- Retention (spec §9, §19, §23): personal codes, referral programme, waitlist.
ALTER TABLE offers ADD COLUMN customer_id uuid REFERENCES customers(id) ON DELETE CASCADE;
ALTER TABLE offers ADD COLUMN purpose text;

CREATE TABLE referral_codes (
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, customer_id),
  UNIQUE (business_id, code)
);
CREATE TABLE referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  referrer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  friend_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','rewarded','void')),
  void_reason text,
  reward_paise integer NOT NULL,
  friend_offer_id uuid REFERENCES offers(id),
  referrer_offer_id uuid REFERENCES offers(id),
  order_id uuid REFERENCES orders(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  rewarded_at timestamptz,
  UNIQUE (business_id, friend_id)
);
CREATE TABLE waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES catalogue_items(id),
  variant_id uuid REFERENCES item_variants(id),
  date_from date NOT NULL,
  date_to date NOT NULL,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','offered','booked','expired','cancelled')),
  offered_start_at timestamptz,
  offered_at timestamptz,
  booking_id uuid REFERENCES bookings(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX waitlist_open ON waitlist (business_id, status, date_from);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['referral_codes','referrals','waitlist'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (vs_can(business_id)) WITH CHECK (vs_can(business_id))', t);
  END LOOP;
END $$;
