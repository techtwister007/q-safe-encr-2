import { salonDefaultTemplate, salonLabels, salonSiteTemplates, salonTaxonomy } from './salon.ts';
export { BLUSH_COLORS, ORCHID_COLORS } from './salon.ts';

export interface VerticalDef {
  key: string;
  name: string;
  labels: Record<string, string>;
  taxonomy: { categories: string[]; services: string[] };
  defaultTemplate: string;
  siteTemplates: { key: string; name: string; vertical: string; config: unknown }[];
  schemaType: string;
}

export const VERTICALS: Record<string, VerticalDef> = {
  salon: { key: 'salon', name: 'Salon & beauty', labels: salonLabels, taxonomy: salonTaxonomy, defaultTemplate: salonDefaultTemplate, siteTemplates: salonSiteTemplates, schemaType: 'BeautySalon' },
};

/** Message templates. The WhatsApp system receives template_key + data; body is used for previews and as the approved wording. */
export const MESSAGE_TEMPLATES: { key: string; category: 'transactional' | 'promotional'; body: string }[] = [
  { key: 'bill_receipt', category: 'transactional', body: '{{business}}: Thank you {{name}}! Bill #{{number}} for {{total}} received. {{balance_line}} View bill: {{bill_url}}' },
  { key: 'booking_confirmation', category: 'transactional', body: '{{business}}: Hi {{name}}, your appointment for {{services}} is confirmed for {{when}}. See you soon!' },
  { key: 'booking_reminder', category: 'transactional', body: '{{business}}: Reminder, {{services}} at {{time}} today. Reply here to reschedule.' },
  { key: 'booking_request_reply', category: 'transactional', body: '{{business}}: Hi {{name}}, we have {{when}} available for {{services}}. Reply YES to confirm.' },
  { key: 'login_otp', category: 'transactional', body: '{{business}}: {{code}} is your login code. It is valid for 5 minutes. Do not share it with anyone.' },
  { key: 'booking_cancelled', category: 'transactional', body: '{{business}}: Your appointment on {{when}} has been cancelled. Book again: {{book_url}}' },
  { key: 'post_visit_feedback_review', category: 'transactional', body: '{{business}}: Thanks for visiting, {{name}}! Please rate us on Google: {{review_url}} Something not right? Tell the owner privately: {{feedback_url}}' },
  { key: 'revisit_reminder', category: 'promotional', body: '{{business}}: Hi {{name}}, it has been {{days}} days since your {{service}}. Book your next visit: {{book_url}}' },
  { key: 'birthday_wish', category: 'promotional', body: '{{business}}: Happy birthday {{name}}! {{offer}}' },
  { key: 'anniversary_wish', category: 'promotional', body: '{{business}}: Happy anniversary {{name}}! {{offer}}' },
  { key: 'entitlement_purchase', category: 'transactional', body: '{{business}}: {{product}} is active. {{balance_line}} Valid till {{expires}}. Your card: {{card_url}}' },
  { key: 'entitlement_low_balance', category: 'transactional', body: '{{business}}: Your prepaid balance is {{balance}}. Top up on your next visit. Card: {{card_url}}' },
  { key: 'entitlement_unused_sessions', category: 'promotional', body: '{{business}}: You still have {{sessions}} left in {{product}}. Book now: {{book_url}}' },
  { key: 'entitlement_expiry', category: 'transactional', body: '{{business}}: Your {{product}} expires on {{expires}} ({{days}} days left). {{balance_line}} Card: {{card_url}}' },
  { key: 'membership_renewal', category: 'transactional', body: '{{business}}: Your {{product}} ends on {{expires}}. Renew on your next visit to keep your benefits.' },
  { key: 'card_link', category: 'transactional', body: '{{business}}: Your card with points and balance: {{card_url}}' },
  { key: 'send_link', category: 'transactional', body: '{{business}}: {{label}}: {{url}}' },
  { key: 'campaign', category: 'promotional', body: '{{business}}: {{message}} Book: {{book_url}}' },
  { key: 'festival_wish', category: 'promotional', body: '{{business}} wishes you a happy {{festival}}! {{message}} Book: {{book_url}}' },
  { key: 'win_back', category: 'promotional', body: '{{business}}: We miss you, {{name}}! {{message}} Book: {{book_url}}' },
  { key: 'complaint_update', category: 'transactional', body: '{{business}}: Hi {{name}}, about your feedback: {{resolution}}' },
  { key: 'owner_daily_summary', category: 'transactional', body: '{{business}} today: {{sales}} sales, {{bills}} bills, {{new_customers}} new. {{summary_line}} {{dashboard_url}}' },
  { key: 'owner_alert', category: 'transactional', body: '{{business}} alert: {{message}} {{url}}' },
  { key: 'monthly_report', category: 'transactional', body: '{{business}}: Your {{period}} growth report is ready: {{url}}' },
];

/** Festival calendar (dates should be verified each year by the agency). */
export const FESTIVALS: { date: string; name: string; verticals: string[] }[] = [
  { date: '2026-08-28', name: 'Raksha Bandhan', verticals: ['*'] },
  { date: '2026-10-11', name: 'Navratri', verticals: ['*'] },
  { date: '2026-10-29', name: 'Karva Chauth', verticals: ['salon'] },
  { date: '2026-11-08', name: 'Diwali', verticals: ['*'] },
  { date: '2026-12-25', name: 'Christmas', verticals: ['*'] },
  { date: '2027-01-01', name: 'New Year', verticals: ['*'] },
  { date: '2027-01-14', name: 'Makar Sankranti', verticals: ['*'] },
  { date: '2027-02-14', name: "Valentine's Day", verticals: ['*'] },
  { date: '2027-03-10', name: 'Eid al-Fitr', verticals: ['*'] },
  { date: '2027-03-22', name: 'Holi', verticals: ['*'] },
];
