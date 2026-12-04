-- The first customer-app template was called "Rose"; it is now "Blush".
UPDATE site_templates SET key = 'salon-blush', name = 'Blush', config = jsonb_set(config, '{ui_template}', '"blush"') WHERE key = 'salon-rose';
UPDATE site_template_versions SET config = jsonb_set(config, '{ui_template}', '"blush"') WHERE config->>'ui_template' = 'rose';
