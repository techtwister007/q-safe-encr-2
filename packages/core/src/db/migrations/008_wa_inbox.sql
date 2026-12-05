-- Inbox: saved replies per salon.
CREATE TABLE wa.saved_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE wa.saved_replies ENABLE ROW LEVEL SECURITY;
ALTER TABLE wa.saved_replies FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant ON wa.saved_replies USING (vs_can(business_id)) WITH CHECK (vs_can(business_id));
CREATE INDEX wa_conversations_awaiting ON wa.conversations (awaiting_reply_since) WHERE awaiting_reply_since IS NOT NULL;
