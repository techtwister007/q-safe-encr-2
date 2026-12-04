-- The first customer-app template was called "Rose"; it is now "Blush".
SELECT set_config('app.platform', 'on', true); -- tables use forced row-level security; this migration acts as the platform
-- If the server already created the new row, move the sites over and drop the old one; otherwise just rename it.
DO $$
DECLARE old_id uuid; new_id uuid;
BEGIN
  SELECT id INTO old_id FROM site_templates WHERE key = 'salon-rose';
  IF old_id IS NULL THEN RETURN; END IF;
  SELECT id INTO new_id FROM site_templates WHERE key = 'salon-blush';
  IF new_id IS NULL THEN
    UPDATE site_templates SET key = 'salon-blush', name = 'Blush', config = jsonb_set(config, '{ui_template}', '"blush"') WHERE id = old_id;
    UPDATE site_template_versions SET config = jsonb_set(config, '{ui_template}', '"blush"') WHERE template_id = old_id;
  ELSE
    UPDATE sites SET template_id = new_id WHERE template_id = old_id;
    UPDATE site_versions SET template_id = new_id WHERE template_id = old_id;
    DELETE FROM site_template_versions WHERE template_id = old_id;
    DELETE FROM site_templates WHERE id = old_id;
  END IF;
END $$;
