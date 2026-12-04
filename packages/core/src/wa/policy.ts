import { hasAgencyPerm, needsApproval, one, q, type Ctx } from '../context.ts';
import { badRequest, forbidden } from '../errors.ts';
import { audit } from '../services/audit.ts';

/**
 * Approval policy (spec §20.3). Default: AI agents act directly, with audit and rollback, on settings, switches,
 * FAQ and flow drafts, template drafts and submissions, lead updates, reports and site changes. Human approval
 * (in the app or by WhatsApp button) for mass or marketing sends, money, mode switches, publishing a bot flow to
 * live customers, deleting data and anything touching more than `multi_salon_threshold` salons at once.
 * Humans with the right permission are never asked to approve their own actions.
 */
export const POLICY_ACTIONS: Record<string, { default: 'direct' | 'approval'; description: string }> = {
  'settings.change': { default: 'direct', description: 'Salon WhatsApp settings and feature switches' },
  'faq.change': { default: 'direct', description: 'FAQ entries and bot flow drafts' },
  'template.draft': { default: 'direct', description: 'Template wording drafts and new versions' },
  'template.submit': { default: 'direct', description: 'Submitting templates to Meta for approval' },
  'lead.update': { default: 'direct', description: 'Lead stage, assignee, follow-up, notes, sequences' },
  'report.send': { default: 'direct', description: 'Generating and sending reports' },
  'inbox.reply': { default: 'direct', description: 'Replies to customers by an agent key (also needs whatsapp.agent_replies on)' },
  'campaign.send': { default: 'approval', description: 'Marketing campaigns and any mass send' },
  'money': { default: 'approval', description: 'Refunds, credit corrections, rewards' },
  'mode.switch': { default: 'approval', description: 'Switching a salon between Mode A and Mode B' },
  'flow.publish': { default: 'approval', description: 'Publishing a bot flow to live customers' },
  'data.delete': { default: 'approval', description: 'Deleting customer data or chats' },
  'multi_salon': { default: 'approval', description: 'Anything affecting more than 5 salons at once' },
};
export const MULTI_SALON_THRESHOLD = 5;

export async function policyMode(ctx: Ctx, agencyId: string, action: string): Promise<'direct' | 'approval'> {
  const row = await one<{ mode: 'direct' | 'approval' }>(ctx, 'SELECT mode FROM wa.approval_policies WHERE agency_id = $1 AND action = $2', [agencyId, action]);
  return row?.mode ?? POLICY_ACTIONS[action]?.default ?? 'approval';
}

/** True when this actor (an AI agent key) must ask a human first for this action. */
export async function agentNeedsApproval(ctx: Ctx, agencyId: string, action: string, salons = 1) {
  if (!needsApproval(ctx)) return false;
  if (salons > MULTI_SALON_THRESHOLD && (await policyMode(ctx, agencyId, 'multi_salon')) === 'approval') return true;
  return (await policyMode(ctx, agencyId, action)) === 'approval';
}

export async function getPolicy(ctx: Ctx, agencyId: string) {
  const rows = await q<{ action: string; mode: string }>(ctx, 'SELECT action, mode FROM wa.approval_policies WHERE agency_id = $1', [agencyId]);
  const set = new Map(rows.map((r) => [r.action, r.mode]));
  return Object.entries(POLICY_ACTIONS).map(([action, d]) => ({ action, description: d.description, default: d.default, mode: set.get(action) ?? d.default }));
}

export async function setPolicy(ctx: Ctx, agencyId: string, action: string, mode: 'direct' | 'approval' | null) {
  if (!POLICY_ACTIONS[action]) throw badRequest(`Unknown action ${action}`);
  if (ctx.actor.type === 'api_key') throw forbidden('Only a human admin can change the approval policy');
  if (!hasAgencyPerm(ctx, agencyId, 'agency.write')) throw forbidden();
  const before = await policyMode(ctx, agencyId, action);
  if (mode === null) await q(ctx, 'DELETE FROM wa.approval_policies WHERE agency_id = $1 AND action = $2', [agencyId, action]);
  else await q(ctx, `INSERT INTO wa.approval_policies (agency_id, action, mode, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (agency_id, action) DO UPDATE SET mode = EXCLUDED.mode, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`, [agencyId, action, mode, ctx.actor.name, ctx.now]);
  await audit(ctx, { agency_id: agencyId, action: 'wa.policy.set', entity: 'approval_policy', entity_id: action, before, after: mode ?? POLICY_ACTIONS[action].default });
  return getPolicy(ctx, agencyId);
}
