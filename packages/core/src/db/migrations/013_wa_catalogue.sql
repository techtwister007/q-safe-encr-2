-- WhatsApp catalogue (spec §7, §22 G7): product feed per salon, sync after menu changes, orders polled.
CREATE TABLE wa.catalogs (
  business_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  catalog_id text,
  feed_hash text,
  synced_hash text,
  last_synced_at timestamptz,
  last_result text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE wa.catalog_orders (
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  order_id text NOT NULL,
  phone text,
  items jsonb NOT NULL,
  lead_id uuid REFERENCES leads(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, order_id)
);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['catalogs','catalog_orders'] LOOP
    EXECUTE format('ALTER TABLE wa.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE wa.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON wa.%I USING (vs_can(business_id)) WITH CHECK (vs_can(business_id))', t);
  END LOOP;
END $$;
