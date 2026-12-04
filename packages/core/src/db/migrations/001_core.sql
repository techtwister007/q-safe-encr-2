-- VectorScale Business OS — core schema
-- Tenancy is enforced by row-level security. The app connects as role vs_app (no BYPASSRLS)
-- and sets per-transaction settings: app.platform ('on'|'off'), app.business_ids, app.agency_ids.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE OR REPLACE FUNCTION vs_csv(name text) RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT string_to_array(coalesce(nullif(current_setting(name, true), ''), ''), ',')
$$;

CREATE OR REPLACE FUNCTION vs_platform() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.platform', true), '') = 'on'
$$;

CREATE OR REPLACE FUNCTION vs_can(b uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT vs_platform() OR (b IS NOT NULL AND b::text = ANY (vs_csv('app.business_ids')))
$$;

CREATE OR REPLACE FUNCTION vs_can_agency(a uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT vs_platform() OR (a IS NOT NULL AND a::text = ANY (vs_csv('app.agency_ids')))
$$;

-- ───────────── Hierarchy ─────────────
CREATE TABLE agencies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  settings jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id),
  vertical text NOT NULL,
  plan text NOT NULL DEFAULT 'basic',
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  tags text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused')),
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  profile jsonb NOT NULL DEFAULT '{}',
  settings jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  address text,
  is_default boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Identity & access ─────────────
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  name text NOT NULL,
  password_hash text,
  is_platform_admin boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE agency_members (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('agency_admin','agency_manager')),
  PRIMARY KEY (agency_id, user_id)
);

CREATE TABLE agency_assignments (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  PRIMARY KEY (agency_id, user_id, business_id)
);

CREATE TABLE staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  role_label text,
  level text,
  phone text,
  commission_bps integer NOT NULL DEFAULT 0,
  commission_overrides jsonb NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE business_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','manager','receptionist','staff')),
  pin_hash text,
  staff_id uuid REFERENCES staff(id),
  extra_permissions text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, user_id)
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'agent' CHECK (kind IN ('agent','whatsapp','integration')),
  token_hash text NOT NULL UNIQUE,
  token_prefix text NOT NULL,
  permissions text[] NOT NULL DEFAULT '{read}',
  risky_requires_approval boolean NOT NULL DEFAULT true,
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE idempotency_keys (
  key text NOT NULL,
  actor_key text NOT NULL,
  status integer NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (key, actor_key)
);

-- ───────────── Feature flags ─────────────
CREATE TABLE flag_definitions (
  key text PRIMARY KEY,
  type text NOT NULL CHECK (type IN ('boolean','number','string','json')),
  default_value jsonb NOT NULL,
  description text NOT NULL,
  owner_editable boolean NOT NULL DEFAULT false,
  category text NOT NULL DEFAULT 'general'
);

CREATE TABLE flag_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type text NOT NULL CHECK (scope_type IN ('platform','vertical','plan','group','business','location')),
  scope_key text NOT NULL,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  agency_id uuid REFERENCES agencies(id) ON DELETE CASCADE,
  key text NOT NULL REFERENCES flag_definitions(key),
  value jsonb NOT NULL,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scope_type, scope_key, key)
);

-- ───────────── Events, audit, approvals ─────────────
CREATE TABLE events (
  id bigserial PRIMARY KEY,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  agency_id uuid,
  type text NOT NULL,
  entity_id text,
  payload jsonb NOT NULL DEFAULT '{}',
  actor jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_business_type ON events (business_id, type, created_at);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  agency_id uuid,
  actor_type text NOT NULL,
  actor_id text,
  actor_name text,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  before jsonb,
  after jsonb,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_business ON audit_log (business_id, created_at DESC);

CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id),
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  type text NOT NULL,
  summary text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','executed','failed')),
  approver_level text NOT NULL DEFAULT 'owner' CHECK (approver_level IN ('owner','agency')),
  requested_by jsonb NOT NULL,
  decided_by jsonb,
  decided_at timestamptz,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE automation_marks (
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, key)
);

-- ───────────── Webhooks ─────────────
CREATE TABLE webhook_endpoints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  url text NOT NULL,
  secret text NOT NULL,
  events text[] NOT NULL DEFAULT '{*}',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint_id uuid NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  agency_id uuid NOT NULL,
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','delivered','failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────── People & customers ─────────────
CREATE TABLE persons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  person_id uuid REFERENCES persons(id),
  phone text,
  name text NOT NULL,
  gender text,
  birthday date,
  anniversary date,
  notes text,
  tags text[] NOT NULL DEFAULT '{}',
  source text NOT NULL DEFAULT 'walk_in',
  family_id uuid NOT NULL DEFAULT gen_random_uuid(),
  whatsapp_consent text NOT NULL DEFAULT 'unknown' CHECK (whatsapp_consent IN ('unknown','opted_in','opted_out')),
  preferred_staff_id uuid REFERENCES staff(id),
  first_visit_at timestamptz,
  last_visit_at timestamptz,
  visits_count integer NOT NULL DEFAULT 0,
  total_spent_paise bigint NOT NULL DEFAULT 0,
  no_show_count integer NOT NULL DEFAULT 0,
  merged_into uuid REFERENCES customers(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customers_phone ON customers (business_id, phone);
CREATE INDEX customers_family ON customers (business_id, family_id);

CREATE TABLE consent_events (
  id bigserial PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  channel text NOT NULL DEFAULT 'whatsapp',
  status text NOT NULL,
  source text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Catalogue & pricing ─────────────
CREATE TABLE catalogue_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'service' CHECK (kind IN ('service','product')),
  taxonomy_key text,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE catalogue_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  category_id uuid REFERENCES catalogue_categories(id),
  kind text NOT NULL DEFAULT 'service' CHECK (kind IN ('service','product')),
  name text NOT NULL,
  description text,
  price_paise integer NOT NULL DEFAULT 0,
  price_type text NOT NULL DEFAULT 'fixed' CHECK (price_type IN ('fixed','from')),
  min_price_paise integer,
  max_price_paise integer,
  duration_min integer NOT NULL DEFAULT 30,
  revisit_min_days integer,
  revisit_max_days integer,
  gst_rate_bps integer NOT NULL DEFAULT 1800,
  hsn_sac text,
  taxonomy_key text,
  tags text[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE item_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES catalogue_items(id) ON DELETE CASCADE,
  dimension text NOT NULL DEFAULT 'option',
  name text NOT NULL,
  price_paise integer NOT NULL,
  duration_min integer,
  active boolean NOT NULL DEFAULT true,
  sort integer NOT NULL DEFAULT 0
);

CREATE TABLE item_addons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES catalogue_items(id) ON DELETE CASCADE,
  name text NOT NULL,
  price_paise integer NOT NULL,
  duration_min integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('flat','percent')),
  value integer NOT NULL,
  scope text NOT NULL DEFAULT 'bill' CHECK (scope IN ('bill','category','item')),
  scope_ids uuid[] NOT NULL DEFAULT '{}',
  valid_from date,
  valid_to date,
  min_bill_paise integer NOT NULL DEFAULT 0,
  combinable_with_member boolean NOT NULL DEFAULT false,
  max_uses integer,
  uses integer NOT NULL DEFAULT 0,
  active boolean NOT NULL DEFAULT true,
  show_on_site boolean NOT NULL DEFAULT true,
  UNIQUE (business_id, code)
);

-- ───────────── Stored value: prepaid, packages, memberships, loyalty ─────────────
CREATE TABLE stored_value_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('prepaid','package','membership')),
  name text NOT NULL,
  description text,
  price_paise integer NOT NULL,
  validity_days integer NOT NULL DEFAULT 365,
  credit_paise integer,
  package_items jsonb NOT NULL DEFAULT '[]',
  member_benefits jsonb NOT NULL DEFAULT '{}',
  family_shareable boolean NOT NULL DEFAULT false,
  gst_rate_bps integer NOT NULL DEFAULT 1800,
  active boolean NOT NULL DEFAULT true,
  show_on_site boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customer_entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id),
  product_id uuid REFERENCES stored_value_products(id),
  type text NOT NULL CHECK (type IN ('prepaid','package','membership')),
  name text NOT NULL,
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','expired','cancelled','refunded')),
  family_shared boolean NOT NULL DEFAULT false,
  order_id uuid,
  session_values jsonb NOT NULL DEFAULT '{}',
  benefits jsonb NOT NULL DEFAULT '{}',
  gst_at_sale boolean NOT NULL DEFAULT false,
  imported boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ledger_entries (
  id bigserial PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL REFERENCES customers(id),
  entitlement_id uuid REFERENCES customer_entitlements(id),
  kind text NOT NULL CHECK (kind IN ('prepaid','session','points','stamps','benefit')),
  item_id uuid,
  delta integer NOT NULL,
  reason text NOT NULL,
  order_id uuid,
  period text,
  note text,
  actor jsonb,
  reverses_id bigint REFERENCES ledger_entries(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ledger_customer ON ledger_entries (business_id, customer_id, kind);
CREATE INDEX ledger_entitlement ON ledger_entries (entitlement_id);
CREATE INDEX ledger_order ON ledger_entries (order_id);

-- ───────────── Orders (bills) & payments ─────────────
CREATE TABLE order_counters (
  business_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  last_number integer NOT NULL DEFAULT 0
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  location_id uuid REFERENCES locations(id),
  number integer NOT NULL,
  customer_id uuid REFERENCES customers(id),
  booking_id uuid,
  status text NOT NULL DEFAULT 'completed' CHECK (status IN ('completed','cancelled')),
  approval_status text NOT NULL DEFAULT 'none' CHECK (approval_status IN ('none','pending','approved','rejected')),
  approval_id uuid,
  gross_paise integer NOT NULL DEFAULT 0,
  member_discount_paise integer NOT NULL DEFAULT 0,
  offer_discount_paise integer NOT NULL DEFAULT 0,
  package_covered_paise integer NOT NULL DEFAULT 0,
  manual_discount_paise integer NOT NULL DEFAULT 0,
  manual_discount_reason text,
  points_redeemed integer NOT NULL DEFAULT 0,
  points_value_paise integer NOT NULL DEFAULT 0,
  stamp_reward_paise integer NOT NULL DEFAULT 0,
  taxable_paise integer NOT NULL DEFAULT 0,
  tax_paise integer NOT NULL DEFAULT 0,
  tax_prepaid_paise integer NOT NULL DEFAULT 0,
  total_paise integer NOT NULL DEFAULT 0,
  paid_paise integer NOT NULL DEFAULT 0,
  due_paise integer NOT NULL DEFAULT 0,
  service_revenue_paise integer NOT NULL DEFAULT 0,
  gst_invoice boolean NOT NULL DEFAULT false,
  tax_inclusive boolean NOT NULL DEFAULT true,
  offer_id uuid REFERENCES offers(id),
  input jsonb NOT NULL DEFAULT '{}',
  revision integer NOT NULL DEFAULT 1,
  notes text,
  created_by jsonb,
  cancelled_reason text,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, number)
);
CREATE INDEX orders_business_created ON orders (business_id, created_at);
CREATE INDEX orders_customer ON orders (business_id, customer_id);

CREATE TABLE order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  order_id uuid NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('service','product','addon','entitlement')),
  item_id uuid,
  variant_id uuid,
  addon_id uuid,
  product_id uuid,
  name text NOT NULL,
  staff_id uuid REFERENCES staff(id),
  category_id uuid,
  qty integer NOT NULL DEFAULT 1,
  unit_price_paise integer NOT NULL,
  gross_paise integer NOT NULL,
  member_discount_paise integer NOT NULL DEFAULT 0,
  offer_discount_paise integer NOT NULL DEFAULT 0,
  package_entitlement_id uuid,
  package_value_paise integer NOT NULL DEFAULT 0,
  benefit_free boolean NOT NULL DEFAULT false,
  bill_discount_paise integer NOT NULL DEFAULT 0,
  net_paise integer NOT NULL,
  tax_rate_bps integer NOT NULL DEFAULT 0,
  tax_paise integer NOT NULL DEFAULT 0,
  commission_paise integer NOT NULL DEFAULT 0,
  sort integer NOT NULL DEFAULT 0
);
CREATE INDEX order_lines_order ON order_lines (order_id);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  order_id uuid REFERENCES orders(id) ON DELETE CASCADE,
  booking_id uuid,
  customer_id uuid REFERENCES customers(id),
  kind text NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment','refund','advance')),
  mode text NOT NULL CHECK (mode IN ('cash','upi','card','prepaid','advance','other')),
  amount_paise integer NOT NULL,
  entitlement_id uuid REFERENCES customer_entitlements(id),
  reference text,
  voided boolean NOT NULL DEFAULT false,
  created_by jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payments_business_created ON payments (business_id, created_at);

-- ───────────── Bookings ─────────────
CREATE TABLE bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  location_id uuid REFERENCES locations(id),
  customer_id uuid REFERENCES customers(id),
  status text NOT NULL CHECK (status IN ('requested','confirmed','arrived','completed','no_show','cancelled')),
  source text NOT NULL DEFAULT 'counter',
  start_at timestamptz,
  event_date date,
  requested_slot jsonb,
  contact_name text,
  contact_phone text,
  notes text,
  order_id uuid,
  reminded_at timestamptz,
  confirmed_at timestamptz,
  arrived_at timestamptz,
  completed_at timestamptz,
  cancelled_reason text,
  created_by jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bookings_business_start ON bookings (business_id, start_at);

CREATE TABLE booking_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id),
  person_label text,
  item_id uuid REFERENCES catalogue_items(id),
  variant_id uuid REFERENCES item_variants(id),
  staff_id uuid REFERENCES staff(id),
  start_at timestamptz,
  duration_min integer NOT NULL DEFAULT 30
);

-- ───────────── Closing, leads, feedback ─────────────
CREATE TABLE closings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  date date NOT NULL,
  expected jsonb NOT NULL,
  counted_cash_paise integer NOT NULL,
  difference_paise integer NOT NULL,
  denominations jsonb,
  note text,
  status text NOT NULL DEFAULT 'closed' CHECK (status IN ('closed','reopened')),
  submitted_by jsonb,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, date)
);

CREATE TABLE leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id),
  name text,
  phone text,
  source text NOT NULL DEFAULT 'manual',
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','booked','lost')),
  interested_item_id uuid REFERENCES catalogue_items(id),
  estimated_value_paise integer,
  notes text,
  lost_reason text,
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  order_id uuid REFERENCES orders(id),
  customer_id uuid REFERENCES customers(id),
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE complaints (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id),
  order_id uuid REFERENCES orders(id),
  feedback_id uuid REFERENCES feedback(id),
  staff_id uuid REFERENCES staff(id),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','resolved')),
  category text,
  description text,
  assignee_user_id uuid REFERENCES users(id),
  resolution_note text,
  opened_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

-- ───────────── Messaging (outbox to VectorScale WhatsApp system) ─────────────
CREATE TABLE message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vertical text NOT NULL DEFAULT '*',
  business_id uuid REFERENCES businesses(id) ON DELETE CASCADE,
  key text NOT NULL,
  category text NOT NULL CHECK (category IN ('transactional','promotional')),
  body text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX message_templates_unique ON message_templates (vertical, coalesce(business_id::text, ''), key);

CREATE TABLE campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  name text NOT NULL,
  segment jsonb NOT NULL,
  template_key text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  scheduled_at timestamptz,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','awaiting_approval','approved','sent','rejected','cancelled')),
  approval_id uuid,
  stats jsonb NOT NULL DEFAULT '{}',
  created_by jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE TABLE message_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  customer_id uuid REFERENCES customers(id),
  recipient text NOT NULL DEFAULT 'customer' CHECK (recipient IN ('customer','owner')),
  phone text NOT NULL,
  name text,
  type text NOT NULL,
  category text NOT NULL CHECK (category IN ('transactional','promotional')),
  template_key text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}',
  links jsonb NOT NULL DEFAULT '{}',
  preview_text text,
  send_after timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','dispatched','sent','delivered','read','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  error text,
  campaign_id uuid REFERENCES campaigns(id),
  dedupe_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  dispatched_at timestamptz,
  status_at timestamptz
);
CREATE UNIQUE INDEX message_requests_dedupe ON message_requests (business_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
CREATE INDEX message_requests_status ON message_requests (status, send_after);
CREATE INDEX message_requests_customer ON message_requests (business_id, customer_id, created_at);

CREATE TABLE festivals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  date date NOT NULL,
  name text NOT NULL,
  verticals text[] NOT NULL DEFAULT '{*}',
  template_key text NOT NULL DEFAULT 'festival_wish'
);

-- ───────────── Reputation & reports ─────────────
CREATE TABLE reputation_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  date date NOT NULL,
  rating numeric(2,1) NOT NULL,
  review_count integer NOT NULL,
  source text NOT NULL DEFAULT 'manual',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  period text NOT NULL,
  data jsonb NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','reviewed','sent')),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  UNIQUE (business_id, period)
);

-- ───────────── Smart links ─────────────
CREATE TABLE smart_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  code text NOT NULL UNIQUE,
  placement text NOT NULL,
  label text,
  kind text NOT NULL DEFAULT 'tap_page' CHECK (kind IN ('tap_page','redirect')),
  destination text,
  buttons jsonb,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE link_events (
  id bigserial PRIMARY KEY,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  link_id uuid REFERENCES smart_links(id) ON DELETE CASCADE,
  event text NOT NULL CHECK (event IN ('open','click')),
  button text,
  source text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX link_events_business ON link_events (business_id, created_at);

-- ───────────── Sites ─────────────
CREATE TABLE site_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vertical text NOT NULL,
  key text NOT NULL UNIQUE,
  name text NOT NULL,
  config jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE site_template_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES site_templates(id) ON DELETE CASCADE,
  version integer NOT NULL,
  config jsonb NOT NULL,
  actor text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, version)
);

CREATE TABLE sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL UNIQUE REFERENCES businesses(id) ON DELETE CASCADE,
  template_id uuid NOT NULL REFERENCES site_templates(id),
  draft jsonb NOT NULL DEFAULT '{"overrides":{},"custom_css":"","custom_home_html":null}',
  published jsonb,
  published_version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE site_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  version integer NOT NULL,
  template_id uuid NOT NULL,
  content jsonb NOT NULL,
  note text,
  actor text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id, version)
);

CREATE TABLE domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  host text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active')),
  verification_token text NOT NULL,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE media_assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  filename text NOT NULL,
  mime text NOT NULL,
  size integer NOT NULL,
  storage_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ───────────── Agency operations ─────────────
CREATE TABLE bulk_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agency_id uuid NOT NULL REFERENCES agencies(id),
  kind text NOT NULL,
  filter jsonb NOT NULL,
  changes jsonb NOT NULL,
  status text NOT NULL DEFAULT 'applied' CHECK (status IN ('applied','rolled_back')),
  results jsonb NOT NULL DEFAULT '[]',
  rollback jsonb NOT NULL DEFAULT '[]',
  actor text,
  created_at timestamptz NOT NULL DEFAULT now(),
  rolled_back_at timestamptz
);

CREATE TABLE onboarding_steps (
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  step text NOT NULL,
  done_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, step)
);

-- ───────────── Row-level security ─────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'locations','staff','business_members','customers','consent_events','catalogue_categories',
    'catalogue_items','item_variants','item_addons','offers','stored_value_products',
    'customer_entitlements','ledger_entries','order_counters','orders','order_lines','payments',
    'bookings','booking_lines','closings','leads','feedback','complaints','campaigns',
    'message_requests','reputation_snapshots','reports','smart_links','link_events','sites',
    'site_versions','domains','media_assets','automation_marks','onboarding_steps'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (vs_can(business_id)) WITH CHECK (vs_can(business_id))', t);
  END LOOP;

  -- rows that may belong to an agency (business_id null) or to a business
  FOREACH t IN ARRAY ARRAY['events','audit_log','approvals','webhook_endpoints','webhook_deliveries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I USING (vs_can(business_id) OR (business_id IS NULL AND vs_can_agency(agency_id))) WITH CHECK (vs_can(business_id) OR (business_id IS NULL AND vs_can_agency(agency_id)))', t);
  END LOOP;
END $$;

ALTER TABLE businesses ENABLE ROW LEVEL SECURITY;
ALTER TABLE businesses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON businesses USING (vs_can(id) OR vs_can_agency(agency_id)) WITH CHECK (vs_can(id) OR vs_can_agency(agency_id));

ALTER TABLE flag_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE flag_values FORCE ROW LEVEL SECURITY;
CREATE POLICY read_all ON flag_values FOR SELECT USING (business_id IS NULL OR vs_can(business_id));
CREATE POLICY write_scoped ON flag_values FOR ALL USING (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id)) OR (business_id IS NULL AND agency_id IS NOT NULL AND vs_can_agency(agency_id)))
  WITH CHECK (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id)) OR (business_id IS NULL AND agency_id IS NOT NULL AND vs_can_agency(agency_id)));

ALTER TABLE message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_templates FORCE ROW LEVEL SECURITY;
CREATE POLICY read_all ON message_templates FOR SELECT USING (business_id IS NULL OR vs_can(business_id));
CREATE POLICY write_scoped ON message_templates FOR ALL USING (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id)))
  WITH CHECK (vs_platform() OR (business_id IS NOT NULL AND vs_can(business_id)));

-- Platform-only tables: writes need platform context
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['site_templates','site_template_versions','festivals','flag_definitions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY read_all ON %I FOR SELECT USING (true)', t);
    EXECUTE format('CREATE POLICY write_platform ON %I FOR ALL USING (vs_platform()) WITH CHECK (vs_platform())', t);
  END LOOP;
END $$;

ALTER TABLE agencies ENABLE ROW LEVEL SECURITY;
ALTER TABLE agencies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON agencies USING (vs_can_agency(id)) WITH CHECK (vs_platform());

ALTER TABLE bulk_operations ENABLE ROW LEVEL SECURITY;
ALTER TABLE bulk_operations FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON bulk_operations USING (vs_can_agency(agency_id)) WITH CHECK (vs_can_agency(agency_id));
