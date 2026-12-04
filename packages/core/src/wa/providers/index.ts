import { ChatSyncProvider } from './chatsync.ts';
import { FakeProvider } from './fake.ts';
import { MetaCloudProvider } from './meta.ts';
import type { NumberRef, WhatsAppProvider } from './types.ts';

export * from './types.ts';
export { fakeWa, FakeProvider, signFakeWebhook } from './fake.ts';
export { ChatSyncProvider, parseMetaWebhook, mapChatSyncError, toChatSyncPlaceholders } from './chatsync.ts';
export { MetaCloudProvider, mapMetaError, toPositional } from './meta.ts';

/**
 * Provider registry: no vendor lock-in. Every number names its adapter; the rest of the engine (templates,
 * conversations, consent, costs, bot, journeys) lives in our database and never sees a provider detail.
 * Moving a salon to another provider = register its number with the new adapter, resubmit the template library,
 * disconnect the old number. Adding a provider (WATI, Gupshup, 360dialog…) = one file implementing
 * WhatsAppProvider + registerProvider('wati', new WatiProvider()). See docs/WHATSAPP_BUILD_STATUS.md.
 */
const registry = new Map<string, WhatsAppProvider>([
  ['fake', new FakeProvider()],
  ['chatsync', new ChatSyncProvider()],
  ['meta', new MetaCloudProvider()],
]);
let override: ((n: NumberRef) => WhatsAppProvider | null) | null = null;

export function registerProvider(name: string, adapter: WhatsAppProvider) {
  if (!/^[a-z][a-z0-9_]{1,30}$/.test(name)) throw new Error('Provider names are lowercase identifiers');
  registry.set(name, adapter);
}
export const providerNames = () => [...registry.keys()];

/** The adapter for a number. Tests can swap adapters (e.g. ChatSync with recorded responses). */
export function providerFor(number: Pick<NumberRef, 'provider'>): WhatsAppProvider {
  const o = override?.(number as NumberRef);
  if (o) return o;
  const p = registry.get(number.provider);
  if (!p) throw new Error(`No WhatsApp provider adapter registered for '${number.provider}'`);
  return p;
}

export function setProviderOverride(fn: ((n: NumberRef) => WhatsAppProvider | null) | null) { override = fn; }
export function setChatSyncProvider(p: WhatsAppProvider) { registry.set('chatsync', p); }
