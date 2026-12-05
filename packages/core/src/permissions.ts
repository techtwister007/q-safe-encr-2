export const BUSINESS_PERMISSIONS = [
  'business.read', 'business.settings', 'catalogue.read', 'catalogue.write', 'staff.write',
  'customers.read', 'customers.write', 'customers.merge', 'customers.phone', 'billing.read', 'billing.write',
  'billing.cancel', 'billing.refund', 'billing.approve', 'ledger.sell', 'ledger.adjust', 'bookings.read',
  'bookings.write', 'closing.write', 'closing.reopen', 'leads.read', 'leads.write', 'feedback.read',
  'feedback.write', 'campaigns.read', 'campaigns.write', 'campaigns.approve', 'dashboard.read',
  'flags.write_owner', 'flags.write', 'site.read', 'site.write', 'links.write', 'outbox.read', 'outbox.write',
  'consent.write', 'users.write', 'audit.read', 'approvals.decide', 'data.import', 'data.export',
  'reports.write', 'reputation.write', 'whatsapp', 'inbox.read', 'inbox.write',
] as const;
export type Permission = (typeof BUSINESS_PERMISSIONS)[number];

export const AGENCY_PERMISSIONS = ['agency.read', 'agency.write', 'templates.write', 'bulk.write', 'keys.write', 'businesses.create'] as const;
export type AgencyPermission = (typeof AGENCY_PERMISSIONS)[number];

export type BusinessRole = 'owner' | 'manager' | 'receptionist' | 'staff';

const RECEPTION: Permission[] = [
  'business.read', 'catalogue.read', 'customers.read', 'customers.write', 'customers.phone', 'billing.read', 'billing.write',
  'ledger.sell', 'bookings.read', 'bookings.write', 'closing.write', 'leads.read', 'leads.write', 'feedback.read',
  'feedback.write', 'site.read', 'outbox.read', 'consent.write', 'inbox.read', 'inbox.write',
];

export const ROLE_PERMISSIONS: Record<BusinessRole, Permission[]> = {
  owner: BUSINESS_PERMISSIONS.filter((p) => p !== 'flags.write' && p !== 'whatsapp'),
  manager: [...RECEPTION, 'billing.cancel', 'dashboard.read', 'campaigns.read', 'customers.merge', 'audit.read', 'catalogue.write', 'staff.write'],
  receptionist: RECEPTION,
  staff: ['business.read', 'catalogue.read', 'bookings.read'],
};

/** Permissions granted to agency members on businesses they can access. */
export const AGENCY_BUSINESS_PERMISSIONS: Permission[] = BUSINESS_PERMISSIONS.filter((p) => p !== 'whatsapp');

/** Permissions for API keys of kind 'whatsapp' (VectorScale's WhatsApp system). */
export const WHATSAPP_PERMISSIONS: Permission[] = [
  'whatsapp', 'business.read', 'catalogue.read', 'customers.read', 'customers.write', 'customers.phone', 'bookings.read',
  'bookings.write', 'leads.write', 'consent.write', 'outbox.read', 'outbox.write',
];

export function expandKeyPermissions(perms: string[]): { business: Permission[]; agency: AgencyPermission[] } {
  const business = new Set<Permission>();
  const agency = new Set<AgencyPermission>();
  for (const p of perms) {
    if (p === 'write' || p === '*') {
      AGENCY_BUSINESS_PERMISSIONS.forEach((x) => business.add(x));
      AGENCY_PERMISSIONS.forEach((x) => agency.add(x));
    } else if (p === 'read') {
      AGENCY_BUSINESS_PERMISSIONS.filter((x) => x.endsWith('.read') || x === 'customers.phone').forEach((x) => business.add(x));
      agency.add('agency.read');
    } else if ((BUSINESS_PERMISSIONS as readonly string[]).includes(p)) business.add(p as Permission);
    else if ((AGENCY_PERMISSIONS as readonly string[]).includes(p)) agency.add(p as AgencyPermission);
  }
  return { business: [...business], agency: [...agency] };
}

/** Actions that an AI agent key cannot perform directly: they become approval requests. */
export const RISKY_ACTIONS = new Set([
  'campaign.send', 'bulk.apply', 'catalogue.bulk_price', 'billing.refund', 'ledger.adjust', 'domain.change', 'business.delete',
  'customers.delete',
]);
