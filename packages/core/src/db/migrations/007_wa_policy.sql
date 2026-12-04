-- Approval policy per agency and action type (spec §20.3): 'direct' (act with audit and rollback) or 'approval'.
CREATE TABLE wa.approval_policies (
  agency_id uuid NOT NULL REFERENCES agencies(id) ON DELETE CASCADE,
  action text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('direct','approval')),
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (agency_id, action)
);
ALTER TABLE wa.approval_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.approval_policies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON wa.approval_policies USING (vs_can_agency(agency_id)) WITH CHECK (vs_can_agency(agency_id));
