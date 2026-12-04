import { ChatSyncProvider } from './chatsync.ts';
import { FakeProvider } from './fake.ts';
import type { NumberRef, WhatsAppProvider } from './types.ts';

export * from './types.ts';
export { fakeWa, FakeProvider, signFakeWebhook } from './fake.ts';
export { ChatSyncProvider, parseMetaWebhook, mapChatSyncError, toChatSyncPlaceholders } from './chatsync.ts';

const fake = new FakeProvider();
let chatsync: WhatsAppProvider = new ChatSyncProvider();
let override: ((n: NumberRef) => WhatsAppProvider | null) | null = null;

/** The adapter for a number. Tests can swap adapters (e.g. ChatSync with recorded responses). */
export function providerFor(number: Pick<NumberRef, 'provider'>): WhatsAppProvider {
  const o = override?.(number as NumberRef);
  if (o) return o;
  return number.provider === 'chatsync' ? chatsync : fake;
}

export function setProviderOverride(fn: ((n: NumberRef) => WhatsAppProvider | null) | null) { override = fn; }
export function setChatSyncProvider(p: WhatsAppProvider) { chatsync = p; }
