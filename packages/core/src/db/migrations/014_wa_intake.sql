-- Salon intake form answers (docs/SALON_ONBOARDING.md sections A–I).
CREATE TABLE wa.intake (
  business_id uuid PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE,
  answers jsonb NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz,
  applied jsonb NOT NULL DEFAULT '[]'
);
ALTER TABLE wa.intake ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.intake FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON wa.intake USING (vs_can(business_id)) WITH CHECK (vs_can(business_id));
