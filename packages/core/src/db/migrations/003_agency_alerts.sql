-- Alerts to the VectorScale team (agency) through the same outbox, e.g. low ratings and complaints.
ALTER TABLE message_requests DROP CONSTRAINT IF EXISTS message_requests_recipient_check;
ALTER TABLE message_requests ADD CONSTRAINT message_requests_recipient_check CHECK (recipient IN ('customer','owner','agency'));

-- Request handling cannot read the agencies table for a salon's public pages (RLS), so the
-- agency's alert number is looked up through this narrow function.
CREATE OR REPLACE FUNCTION vs_agency_alert_phone(bid uuid) RETURNS text
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT nullif(a.settings->>'alert_phone', '') FROM businesses b JOIN agencies a ON a.id = b.agency_id WHERE b.id = bid
$$;
REVOKE ALL ON FUNCTION vs_agency_alert_phone(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vs_agency_alert_phone(uuid) TO vs_app;

-- Agency admins may change their own agency's settings (the API checks agency.write first);
-- RLS only lets platform admins write the agencies table directly.
CREATE OR REPLACE FUNCTION vs_set_agency_settings(aid uuid, patch jsonb) RETURNS boolean
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT vs_can_agency(aid) THEN RAISE EXCEPTION 'not allowed'; END IF;
  UPDATE agencies SET settings = settings || patch WHERE id = aid;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION vs_set_agency_settings(uuid, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION vs_set_agency_settings(uuid, jsonb) TO vs_app;
