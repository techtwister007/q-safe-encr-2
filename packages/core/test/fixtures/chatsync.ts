/**
 * Recorded ChatSync responses (shapes and messages taken from https://developer.chatsyncs.com, revision 3 review).
 * Includes the HTTP-200 failures with status "0", the status-"1" not-found answers and the boolean `false`.
 */
export const CS = {
  sendOk: { status: 200, body: { status: '1', wa_message_id: 'wamid.HBgMOTE5ODAwMDAwMDAxFQIAERgSQ0', message: 'Message sent successfully.' } },
  sendOutsideWindow: { status: 200, body: { status: '0', message: 'Sending message outside 24 hour window is not allowed. You can only send template message to this user.' } },
  notAllowedEndpoint: { status: 200, body: { status: '0', message: 'This API key is not allowed to access this endpoint.' } },
  unauthenticated: { status: 401, body: { message: 'Unauthenticated.' } },
  loginRedirect: { status: 302, html: '<html><body>Login</body></html>' },
  accountNotFound: { status: 200, body: { status: '0', message: 'WhatsApp account not found.' } },
  buttonsOk: { status: 200, body: { status: '1', wa_message_id: 'wamid.BUTTONS1', message: 'Message sent successfully.' } },
  buttonTitleTooLong: { status: 200, body: { status: '0', message: 'Button title may not be greater than 20 characters.' } },
  templateSendOk: { status: 200, body: { status: '1', wa_message_id: 'wamid.TEMPLATE1', message: 'Template message has been sent successfully.' } },
  templateNotFound: { status: 200, body: { status: '0', message: 'Message template not found' } },
  healthyEcosystem: { status: 200, body: { status: '0', message: "(#131049) This message was not delivered to maintain healthy ecosystem engagement." } },
  messageStatusRead: { status: 200, body: { status: '1', message: { message_status: 'read', delivery_status_updated_at: '2026-10-03 18:44:19', read_time: '2026-10-03 18:44:32' } } },
  messageStatusFailed: { status: 200, body: { status: '1', message: { message_status: 'failed', failed_time: '2026-10-03 18:44:19', failed_reason: 'Message undeliverable' } } },
  templateCreateOk: { status: 200, body: { status: '1', message: 'Template has been created and submitted to WhatsApp successfully. It needs to be approved by WhatsApp before use.',
    data: { id: 184, template_id: '129847192847192', template_name: 'vs_booking_reminder_v1', template_type: 'mixed', category: 'UTILITY', language: 'en', status: 'Submitted',
      variable_map: { body: { 1: '#!name!#', 2: '#!services!#', 3: '#!time!#' } } } } },
  templateNameExists: { status: 200, body: { status: '0', message: 'WhatsApp template name already exists.' } },
  templateStatusApproved: { status: 200, body: { status: '1', message: 'Template status fetched successfully.', data: { template_id: '129847192847192', template_name: 'vs_booking_reminder_v1', status: 'APPROVED', category: 'UTILITY', language: 'en', quality_score: { score: 'UNKNOWN', date: 1788801570 }, rejected_reason: 'NONE' } } },
  templateStatusRejected: { status: 200, body: { status: '1', message: 'Template status fetched successfully.', data: { template_id: '129847192847193', template_name: 'vs_campaign_v1', status: 'REJECTED', category: 'MARKETING', language: 'en', quality_score: { score: 'UNKNOWN', date: 1788801570 }, rejected_reason: 'INVALID_FORMAT' } } },
  templateList: { status: 200, body: { status: '1', message: [
    { id: 48, template_id: '437509121867805', template_name: 'vs_booking_reminder_v1', status: 'Approved', template_json: '{"access_token":"EAAG-SECRET-TOKEN"}' },
  ] } },
  automationPaused: { status: 200, body: { status: '1', message: 'Subscriber automation status updated successfully.', data: { subscriber_id: 144, phone_number: '919800000001', bot_status: '0', bot_status_label: 'paused', ai_agent_status: '0', ai_agent_status_label: 'paused' } } },
  catalogNotFound: { status: 200, body: { status: '1', message: 'Catalog not found' } },
  catalogSyncOk: { status: 200, body: { status: '1', message: 'Catalog sync started successfully.' } },
  orderNotFound: { status: 200, body: { status: false, message: 'Order not found' } },
  // shape from a live account (2026-12-05), personal fields replaced
  myInfo: { status: 200, body: { status: '1', message: { user_id: 77, user_type: 'Member', name: '(name)', email: '(email)', mobile: null, package_name: 'Trial', expired_date: '2026-12-12 00:00:00', created_at: '2026-12-05 02:24:19', status: '1', last_login_at: '2026-12-05 02:24:19', last_login_ip: '(ip)',
    bot_subscriber_data: { limit: 1000, count: 812 }, message_credit_data: { limit: 'unlimited', used: 0 }, whatsapp_bots_details: [{ phone_number_id: '1122334455', display_phone_number: '919000000000' }] } } },
  // Shape as documented for Subscriber Get / List: chat_id, names, created_at; no last-message time.
  subscriberListPage1: { status: 200, body: { status: '1', message: [
    { subscriber_id: 101, chat_id: '919800000101', first_name: 'Riya', last_name: '', email: '', gender: '', created_at: '2026-10-01 10:00:00', assigned_agent_id: null, assigned_agent: '', bot_reply_label: 'active', ai_reply_label: 'active', label_names: 'VIP', custom_fields: 'city:Mumbai' },
    { subscriber_id: 106, chat_id: 'BD.2035698430387918', first_name: 'No phone', created_at: '2026-10-01 10:00:00' },
    { subscriber_id: 102, chat_id: '919800000102', first_name: 'Old 1', created_at: '2026-09-01 10:00:00' },
    { subscriber_id: 103, chat_id: '919800000103', first_name: 'Old 2', created_at: '2026-09-01 10:00:00' },
    { subscriber_id: 104, chat_id: '919800000104', first_name: 'Old 3', created_at: '2026-09-01 10:00:00' },
    { subscriber_id: 105, chat_id: '919800000105', first_name: 'Never fetched', created_at: '2026-09-01 10:00:00' },
  ], nextOffset: 2 } },
  conversationOld: { status: 200, body: { status: '1', message: [
    { sender: 'user', message_content: JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { messages: [{ id: 'wamid.OLD', from: '919800000102', timestamp: String(Date.parse('2026-11-01T10:00:00Z') / 1000), type: 'text', text: { body: 'old' } }] } }] }] }) },
  ], nextOffset: null } },
  conversation101: { status: 200, body: { status: '1', message: [
    { sender: 'bot', message_content: '{"message":"hello"}' },
    { sender: 'user', message_content: JSON.stringify({ entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: '919800000101', profile: { name: 'Riya' } }], messages: [{ id: 'wamid.POLL1', from: '919800000101', timestamp: String(Date.parse('2026-12-04T10:00:00Z') / 1000), type: 'text', text: { body: 'Hi, is the salon open today?' } }] } }] }] }) },
  ], nextOffset: null } },
};

export type Fixture = { status: number; body?: unknown; html?: string };

/** A fetch stand-in that answers from fixtures by path, recording every request. */
export function fixtureFetcher(routes: Record<string, Fixture | Fixture[]>) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: string | null }[] = [];
  const fetcher = async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const path = u.pathname.replace(/^\/api\/v1/, '');
    let body: string | null = null;
    if (typeof init.body === 'string') body = init.body;
    else if (init.body instanceof URLSearchParams) body = init.body.toString();
    else if (init.body) body = '[multipart]';
    calls.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, body });
    const r = routes[path];
    const f = Array.isArray(r) ? r.shift() : r;
    if (!f) return new Response(JSON.stringify({ status: '0', message: `no fixture for ${path}` }), { status: 200 });
    if (f.html) return new Response(f.html, { status: f.status, headers: { 'content-type': 'text/html', location: '/login' } });
    return new Response(JSON.stringify(f.body), { status: f.status, headers: { 'content-type': 'application/json' } });
  };
  return { fetcher, calls };
}
