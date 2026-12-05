import { MESSAGE_TEMPLATES } from '../verticals/index.ts';
import type { Button } from './providers/types.ts';

/**
 * How each message type travels on WhatsApp (spec §4.2, §21):
 *  - priority in the send queue (login codes > transactional > service replies > marketing);
 *  - the Meta category of its template (utility / marketing / authentication);
 *  - reply buttons (max 3, titles ≤ 20 chars) that invite a tap, because a tap reopens the free window.
 *
 * Button ids are `act:<action>` and get `:<ref>` (e.g. the booking id) appended when sent, so a tap can be traced back.
 */
export type WaCategory = 'service' | 'utility' | 'marketing' | 'authentication';
export interface TypeInfo { category: Exclude<WaCategory, 'service'>; priority: number; buttons?: Button[]; ref?: string; holdout?: boolean }

export const PRIORITY = { otp: 0, transactional: 1, service: 2, marketing: 3 } as const;

const B = (id: string, title: string): Button => ({ id: `act:${id}`, title });
export const BTN = {
  confirm: B('confirm', 'Confirm'), reschedule: B('reschedule', 'Reschedule'), cancel: B('cancel', 'Cancel'), late: B('late', 'Running late'),
  loved: B('rate_happy', 'Loved it'), ok: B('rate_ok', 'It was OK'), unhappy: B('rate_unhappy', 'Not happy'),
  rate: B('rate', 'Rate your visit'), book: B('book', 'Book now'), bookNext: B('book_next', 'Book next visit'), card: B('card', 'My card'),
  stop: B('stop_offers', 'Stop offers'), menu: B('menu', 'Menu'), human: B('human', 'Talk to us'), yes: B('yes', 'Yes'), no: B('no', 'No'),
  approve: B('approve', 'Approve'), reject: B('reject', 'Reject'), view: B('view', 'View'), more: B('more', 'More'), offers: B('offers', 'Offers'),
  prices: B('prices', 'Prices'), waitlist: B('waitlist', 'Notify me'), topup: B('topup', 'Top up'), renew: B('renew', 'Renew'),
  callme: B('call_me', 'Call me back'), onMyWay: B('on_my_way', 'On my way'), rebook: B('rebook_missed', 'Rebook'),
};

/** Per message type; types not listed fall back to their core category. */
export const TYPE_INFO: Record<string, Partial<TypeInfo>> = {
  login_otp: { category: 'authentication', priority: PRIORITY.otp },
  booking_confirmation: { buttons: [BTN.reschedule, BTN.cancel], ref: 'booking_id' },
  booking_request_received: {},
  booking_reminder: { buttons: [BTN.confirm, BTN.reschedule, BTN.cancel], ref: 'booking_id' },
  booking_request_reply: { buttons: [BTN.yes, BTN.no], ref: 'booking_id' },
  booking_cancelled: { buttons: [BTN.book] },
  waitlist_slot_open: { buttons: [B('waitlist_take', 'Book this slot'), B('waitlist_pass', 'No thanks')], ref: 'waitlist_id' },
  bill_receipt: { buttons: [BTN.rate, BTN.bookNext], ref: 'order_id' },
  post_visit_feedback_review: { buttons: [BTN.loved, BTN.ok, BTN.unhappy], ref: 'order_id' },
  review_reminder: { category: 'utility' },
  referral_invite: { category: 'marketing', buttons: [B('referral_share', 'Share my code')] },
  referral_reward: { category: 'utility' },
  revisit_reminder: { buttons: [BTN.book, BTN.stop], holdout: true },
  rebook_prompt: { category: 'utility', buttons: [B('rebook_yes', 'Yes, book it'), B('rebook_other', 'Another time')] },
  birthday_wish: { buttons: [BTN.book, BTN.stop], holdout: true },
  anniversary_wish: { buttons: [BTN.book, BTN.stop], holdout: true },
  win_back: { buttons: [BTN.book, BTN.stop], holdout: true },
  win_back_survey: { category: 'marketing', buttons: [B('why_price', 'Price'), B('why_service', 'Service'), B('why_other', 'Other reason')], holdout: true },
  entitlement_low_balance: { buttons: [BTN.topup, BTN.card] },
  entitlement_unused_sessions: { buttons: [BTN.book, BTN.card] },
  entitlement_expiry: { buttons: [BTN.book, BTN.card] },
  membership_renewal: { buttons: [BTN.renew, BTN.card] },
  loyalty_milestone: { category: 'marketing', buttons: [BTN.book, BTN.stop], holdout: true },
  membership_upsell: { category: 'marketing', buttons: [B('membership_info', 'Show me'), BTN.stop], holdout: true },
  lead_followup: { category: 'utility', buttons: [BTN.book, BTN.human] },
  no_show_followup: { category: 'utility', buttons: [B('rebook_missed', 'Rebook'), B('call_me', 'Call me back')] },
  lead_check_in: { category: 'utility', buttons: [B('lead_later', 'Remind me later'), B('lead_price', 'Too expensive'), B('lead_no', 'Not interested')] },
  call_missed: { category: 'utility', buttons: [B('call_me', 'Call me later'), BTN.book, B('call_not_now', 'Not now')] },
  abandoned_booking: { category: 'utility', buttons: [B('resume_booking', 'Yes, confirm'), B('restart_booking', 'Pick another')] },
  campaign: { buttons: [BTN.book, BTN.stop], holdout: true },
  festival_wish: { buttons: [BTN.book, BTN.stop], holdout: true },
  last_minute_openings: { category: 'marketing', buttons: [BTN.book, BTN.stop] },
  prep_message: { category: 'utility' },
  aftercare: { category: 'utility' },
  replenishment: { category: 'marketing', buttons: [B('keep_one', 'Keep one for me'), BTN.stop], holdout: true },
  running_late_notice: { category: 'utility', buttons: [BTN.reschedule] },
  disruption_notice: { category: 'utility', buttons: [B('keep_new_stylist', 'Keep the time'), BTN.reschedule], ref: 'booking_id' },
  advance_request: { category: 'utility', buttons: [B('advance_paid', 'I have paid')], ref: 'booking_id' },
  gift_voucher: { category: 'utility', buttons: [BTN.book] },
  your_look: { category: 'utility' },
  card_link: {}, send_link: {}, price_list: {}, review_link: {},
  owner_daily_summary: {}, monthly_report: {},
  owner_alert: { priority: PRIORITY.transactional },
  approval_request: { category: 'utility', priority: PRIORITY.transactional, buttons: [BTN.approve, BTN.reject, BTN.view], ref: 'approval_token' },
  growth_suggestion: { category: 'utility', buttons: [BTN.approve, B('skip', 'Not now')], ref: 'suggestion_id' },
  bridal_countdown: { category: 'utility' },
  whatsapp_welcome: { category: 'marketing' },
};

/** Extra engine-only wording (core has no row for these). `{{business}}: ` is the Mode A prefix. */
export const EXTRA_TEMPLATES: { key: string; category: 'transactional' | 'promotional'; body: string }[] = [
  { key: 'booking_request_received', category: 'transactional', body: '{{business}}: Hi {{name}}, we got your request for {{services}}. We are confirming your slot and will message you shortly.' },
  { key: 'waitlist_slot_open', category: 'transactional', body: '{{business}}: Good news {{name}}, {{when}} just opened up for {{services}}. Tap to book it before someone else does.' },
  { key: 'review_reminder', category: 'transactional', body: '{{business}}: Thanks again for visiting, {{name}}. If you have a minute, a Google review helps us a lot: {{review_url}}' },
  { key: 'referral_invite', category: 'promotional', body: '{{business}}: Gift a friend {{reward}} off their first visit and get {{reward}} credit yourself. Your code: {{code}} (on bills of {{min_bill}} or more). Share: {{share_url}}' },
  { key: 'referral_reward', category: 'transactional', body: '{{business}}: {{friend}} just had their first visit. {{reward}} credit is added to your card (usable on bills of {{min_bill}} or more).' },
  { key: 'rebook_prompt', category: 'transactional', body: '{{business}}: Your next {{service}} is due around {{date}}. Shall we book {{slot}}{{stylist_line}}?' },
  { key: 'win_back_survey', category: 'promotional', body: '{{business}}: We miss you, {{name}}. Was there anything we could do better? Your answer goes straight to the owner.' },
  { key: 'loyalty_milestone', category: 'promotional', body: '{{business}}: {{name}}, you are only {{points_left}} points away from {{reward}}. Book your next visit: {{book_url}}' },
  { key: 'membership_upsell', category: 'promotional', body: '{{business}}: {{name}}, with {{membership}} you would have saved {{savings}} on your last {{visits}} visits. Want the details?' },
  { key: 'lead_followup', category: 'transactional', body: '{{business}}: Hi {{name}}, you asked about {{interest}}. {{message}}' },
  { key: 'no_show_followup', category: 'transactional', body: '{{business}}: Hi {{name}}, we missed you today at {{time}} for {{services}}. Hope everything is okay! Want to pick a new time?' },
  { key: 'lead_check_in', category: 'transactional', body: '{{business}}: Hi {{name}}, about your enquiry for {{interest}}: is it still on your mind?' },
  { key: 'call_missed', category: 'transactional', body: '{{business}}: Hi {{name}}, we just tried calling you. When is a good time to call back?' },
  { key: 'abandoned_booking', category: 'transactional', body: '{{business}}: Still want {{slot}} for {{services}}? Tap to confirm.' },
  { key: 'last_minute_openings', category: 'promotional', body: '{{business}}: Last-minute openings tomorrow: {{slots}}. {{offer_line}} Book: {{book_url}}' },
  { key: 'prep_message', category: 'transactional', body: '{{business}}: Before your {{service}} on {{when}}: {{note}}' },
  { key: 'aftercare', category: 'transactional', body: '{{business}}: Aftercare for your {{service}}: {{note}}' },
  { key: 'replenishment', category: 'promotional', body: '{{business}}: Running low on {{product}}? We can keep one ready for your next visit.' },
  { key: 'running_late_notice', category: 'transactional', body: '{{business}}: Sorry {{name}}, we are running about {{minutes}} minutes late today. Your {{time}} slot will start a little later.' },
  { key: 'disruption_notice', category: 'transactional', body: '{{business}}: {{message}}' },
  { key: 'advance_request', category: 'transactional', body: '{{business}}: To hold your {{when}} booking please pay an advance of {{amount}}: {{upi_url}}' },
  { key: 'gift_voucher', category: 'transactional', body: '{{business}}: {{from}} sent you a gift: {{gift}}! Code {{code}}, valid till {{expires}}. {{message}}' },
  { key: 'your_look', category: 'transactional', body: '{{business}}: Your new look, {{name}}! Share it and tag us {{instagram}}' },
  { key: 'price_list', category: 'transactional', body: '{{business}}: Our services and prices: {{url}}' },
  { key: 'review_link', category: 'transactional', body: '{{business}}: We would love your review: {{url}}' },
  { key: 'approval_request', category: 'transactional', body: '{{business}}: Approval needed: {{summary}}. Expires in {{hours}} hours.' },
  { key: 'growth_suggestion', category: 'transactional', body: '{{business}}: Suggested this week: {{summary}} Expected: {{impact}}. Cost: {{cost}}.' },
  { key: 'bridal_countdown', category: 'transactional', body: '{{business}}: {{days}} days to go, {{name}}! {{message}}' },
  { key: 'whatsapp_welcome', category: 'promotional', body: '{{business}} now has its own WhatsApp number. Save it to get booking updates and offers here.' },
];

export function allCoreTemplates() {
  const seen = new Set(MESSAGE_TEMPLATES.map((t) => t.key));
  return [...MESSAGE_TEMPLATES, ...EXTRA_TEMPLATES.filter((t) => !seen.has(t.key))];
}

export function typeInfo(type: string, coreCategory?: 'transactional' | 'promotional'): TypeInfo {
  const t = TYPE_INFO[type] ?? {};
  const fromCore = allCoreTemplates().find((x) => x.key === type)?.category ?? coreCategory ?? 'transactional';
  const category = t.category ?? (fromCore === 'promotional' ? 'marketing' : 'utility');
  return {
    category, priority: t.priority ?? (category === 'authentication' ? PRIORITY.otp : category === 'marketing' ? PRIORITY.marketing : PRIORITY.transactional),
    buttons: t.buttons, ref: t.ref, holdout: t.holdout ?? false,
  };
}

const PREFIX = /^\{\{\s*business\s*\}\}\s*(:|wishes you)\s*/;
/** Mode A wording names the salon; Mode B is the same text without that prefix (the profile already shows it). */
export function variantBody(body: string, variant: 'A' | 'B'): string {
  if (variant === 'A') return body;
  if (/^\{\{\s*business\s*\}\}\s*wishes you/.test(body)) return body.replace(/^\{\{\s*business\s*\}\}\s*wishes you/, 'Wishing you');
  return body.replace(PREFIX, '').replace(/^./, (c) => c.toUpperCase());
}
export const stripSalonPrefix = (text: string, salon: string) => (text.startsWith(`${salon}: `) ? text.slice(salon.length + 2) : text);
export const templateVars = (body: string) => [...new Set([...body.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]))];
