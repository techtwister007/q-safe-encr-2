/**
 * Playbooks (spec §20.2) served as MCP prompts: the step-by-step jobs an operations employee does, written for an
 * AI agent (Claude Code) using this server's tools. Every tool named here exists (checked by a test).
 */
export interface Playbook { name: string; description: string; args: { name: string; description: string; required?: boolean }[]; steps: string[]; tools: string[] }

export const PLAYBOOKS: Playbook[] = [
  {
    name: 'daily_ops', description: 'Morning routine: work through the operations queue across all salons',
    args: [{ name: 'aid', description: 'Agency id (from whoami)', required: true }],
    tools: ['ops_queue', 'wa_agency_overview', 'list_approvals', 'wa_list_calls', 'wa_call_stats'],
    steps: [
      'Call `ops_queue` with the agency id. Work top-down by priority (1 = today).',
      'For each item use the tools listed with it. Fix what you are allowed to fix directly (settings, templates, FAQ, flow drafts, leads, reports).',
      'Anything that sends marketing, moves money, switches a WhatsApp mode, publishes a bot flow, deletes data or touches more than 5 salons becomes an approval: say clearly what is waiting and for whom.',
      'Calls: `calls_overdue` items mean people are waiting for a phone call from reception. Read `wa_list_calls` for that salon and tell the human who to call first (priority 1: asked for a call, ad enquiries, high-value, unhappy). You cannot call; reception logs the outcome.',
      'Finish with `wa_agency_overview` and a short summary for the human: fixed, waiting for approval, needs a phone call.',
    ],
  },
  {
    name: 'onboard_salon', description: 'Set up a new salon end to end from the intake form (docs/SALON_ONBOARDING.md A–I)',
    args: [{ name: 'aid', description: 'Agency id', required: true }, { name: 'salon_name', description: 'Salon brand name', required: true }],
    tools: ['create_business', 'wa_get_intake', 'wa_save_intake', 'upsert_category', 'upsert_item', 'upsert_staff', 'import_customers', 'wa_register_number', 'wa_submit_templates', 'wa_template_status', 'wa_save_faq', 'wa_get_flow', 'set_flag', 'update_site_draft', 'publish_site', 'create_link', 'get_onboarding', 'wa_simulate_inbound'],
    steps: [
      'Create the business with `create_business` (template for its vertical). Keep its id.',
      'Fill the intake with `wa_save_intake` section by section (A business, B menu notes, C team, D offers and policies, E customers, F WhatsApp, G brand, H agreements, I physical setup). Ask the human for anything you do not have; never invent phone numbers.',
      'Type the menu in with `upsert_category` / `upsert_item` (prices in paise, durations, "from" prices, variants), the team with `upsert_staff`, then `import_customers` if a list was given (consent as the salon stated it).',
      'Apply the intake with `wa_save_intake` {apply: true}: profile, switches (stylist mode, AI receptionist, booking mode, minimum bill, review routing…) and FAQ go into the salon. A mode switch by an agent needs approval.',
      'WhatsApp: Mode A works at once on the shared number. Mode B: `wa_register_number` (provider chatsync or meta, api_key_ref = NAME of the env var holding the key), then `wa_submit_templates`, then check `wa_template_status` until approved. ChatSync webhooks are unsigned: ask the human to put a long random secret in a server env var (you never see it), set `webhook_secret_ref` to that variable\'s NAME with `wa_update_number`, and have the human paste `/api/v1/wa/webhooks/{number_id}/{secret}` into ChatSync (Bot Settings → Webhook: Incoming Message, Message Status Change; Outgoing Message only if staff reply from ChatSync or the phone).',
      'Bot: read `wa_get_flow` (type pack menu); add salon FAQs with `wa_save_faq`.',
      'Website: `update_site_draft` → `publish_site`; QR/NFC: `create_link` for each placement.',
      'Run the go-live tests: a test conversation with `wa_simulate_inbound` (fake provider) or a real test message; a 2★ test rating must reach the owner and the VectorScale alert number.',
      'Finish with `get_onboarding`: every step done, intake complete.',
    ],
  },
  {
    name: 'onboarding_gaps', description: 'List what is still missing before go-live, across all salons',
    args: [{ name: 'aid', description: 'Agency id', required: true }],
    tools: ['onboarding_gaps', 'wa_get_intake'],
    steps: ['Call `onboarding_gaps`. For each salon, group the missing ★ intake items by section and the pending checklist steps.', 'Write one short message per salon the human can forward to the owner, asking only for what is missing.'],
  },
  {
    name: 'change_client_settings', description: 'Change a salon setting safely: read → dry run → apply → verify',
    args: [{ name: 'bid', description: 'Business id', required: true }, { name: 'change', description: 'What to change', required: true }],
    tools: ['get_flags', 'set_flag', 'list_flag_definitions'],
    steps: ['Read the current value with `get_flags` (and `list_flag_definitions` for the meaning).', 'Call `set_flag` with dry_run: true and show the change.', 'Apply it, then read `get_flags` again to confirm the new value and where it comes from.'],
  },
  {
    name: 'push_template_update', description: 'Change a WhatsApp template wording and roll it out to every number',
    args: [{ name: 'key', description: 'Message type, e.g. booking_reminder', required: true }],
    tools: ['wa_list_templates', 'wa_lint_template', 'wa_save_template_version', 'wa_bulk_submit_templates', 'wa_template_status'],
    steps: ['Read the current versions with `wa_list_templates`.', 'Check the new wording with `wa_lint_template` (utility wording must stay factual; no variable at the start or end).', 'Save it with `wa_save_template_version` (a new versioned name; the old one keeps sending until approved). Do it for variant A (names the salon) and B.', '`wa_bulk_submit_templates` with dry_run first, then for real (needs approval for more than 5 salons when the policy says so).', 'Track `wa_template_status`; rejected ones get a compliant rewrite from `wa_lint_template`.'],
  },
  {
    name: 'update_bot', description: 'Improve the chatbot: edit the flow or FAQ, test in the simulator, publish, watch hand-overs',
    args: [{ name: 'bid', description: 'Business id', required: true }],
    tools: ['wa_get_flow', 'wa_list_ai_reviews', 'wa_save_faq', 'wa_validate_flow', 'wa_update_flow_draft', 'wa_simulate_inbound', 'wa_publish_flow', 'wa_close_ai_review'],
    steps: ['Read `wa_list_ai_reviews`: what made the AI hand over or get rated badly?', 'Fix with an FAQ (`wa_save_faq`) or a flow change (`wa_validate_flow` → `wa_update_flow_draft`).', 'Test with `wa_simulate_inbound` (several phrasings, English and Hinglish).', '`wa_publish_flow` (an approval when you are an agent).', 'Close the review items with `wa_close_ai_review` noting the fix.'],
  },
  {
    name: 'monthly_review', description: 'Monthly reports for every salon: generate, read, add a note, send',
    args: [{ name: 'aid', description: 'Agency id', required: true }, { name: 'month', description: 'YYYY-MM', required: true }],
    tools: ['list_businesses', 'generate_report', 'get_report', 'wa_metrics', 'send_report'],
    steps: ['For each salon (`list_businesses`): `generate_report` for the month, read it with `get_report` (the WhatsApp section shows bookings in chat, first-reply time, uplift vs hold-out, cost and ROI).', 'Write a 2–3 line note: the win, the gap, one suggestion.', '`send_report` with the note.'],
  },
  {
    name: 'plan_campaign_calendar', description: 'Next month\'s festivals → a draft campaign per salon → owner approval',
    args: [{ name: 'aid', description: 'Agency id', required: true }, { name: 'month', description: 'YYYY-MM', required: true }],
    tools: ['list_businesses', 'preview_segment', 'wa_campaign_estimate', 'create_campaign', 'submit_campaign'],
    steps: ['Pick the festivals in that month that fit each salon type and city.', 'For each salon: choose a segment (`preview_segment`), check reach and cost with `wa_campaign_estimate`, draft with `create_campaign` (every offer states its minimum bill; add data.ab with two wordings to A/B test).', '`submit_campaign`: the owner approves in the app or by WhatsApp button. List what is waiting.'],
  },
  {
    name: 'health_fix', description: 'Diagnose one operations-queue item and fix it or escalate',
    args: [{ name: 'aid', description: 'Agency id', required: true }, { name: 'kind', description: 'Item kind from ops_queue', required: true }],
    tools: ['ops_queue', 'wa_number_health', 'wa_list_queue', 'wa_retry_message', 'wa_engine_health', 'wa_template_status', 'wa_list_conversations'],
    steps: ['Re-read the item in `ops_queue`.', 'Number quality: `wa_number_health`, pause campaigns, review recent marketing. Failed sends: `wa_list_queue` (status dead), fix the cause, `wa_retry_message`. Engine lag: `wa_engine_health`.', 'If the fix needs the salon or the provider (ChatSync/Meta), write the exact message for the human to send.'],
  },
  {
    name: 'offboard_salon', description: 'A salon leaves: export data, disconnect the number, archive',
    args: [{ name: 'bid', description: 'Business id', required: true }],
    tools: ['wa_list_numbers', 'wa_update_number', 'update_business'],
    steps: ['Tell the human to download the export (GET /businesses/{bid}/export and customers.csv) and hand it to the owner.', 'Mode A: messaging stops (pause the business). Mode B: the number stays the salon\'s; `wa_update_number` status disconnected.', '`update_business` status paused (an approval if the policy asks). Nothing is deleted without a human.'],
  },
];

export function playbookText(p: Playbook, args: Record<string, string>) {
  const given = Object.entries(args).filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`).join('\n');
  return `# Playbook: ${p.name}\n${p.description}\n${given ? `\nInputs:\n${given}\n` : ''}\nSteps:\n${p.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\nTools: ${p.tools.map((t) => `\`${t}\``).join(', ')}.\nUse dry_run: true first for anything you are unsure about. Risky actions return 202 with an approval request; you cannot approve.`;
}
