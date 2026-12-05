-- No vendor lock-in: the provider is any adapter in the engine's registry (chatsync, meta, wati, …), validated in code.
ALTER TABLE wa.numbers DROP CONSTRAINT IF EXISTS numbers_provider_check;
ALTER TABLE wa.numbers ADD CONSTRAINT numbers_provider_name CHECK (provider ~ '^[a-z][a-z0-9_]{1,30}$');
-- A salon can prepare a new number (another provider) as 'pending' while the old one keeps sending; only one connected.
DROP INDEX IF EXISTS wa.wa_numbers_one_own;
CREATE UNIQUE INDEX wa_numbers_one_own ON wa.numbers (business_id) WHERE business_id IS NOT NULL AND status = 'connected';
