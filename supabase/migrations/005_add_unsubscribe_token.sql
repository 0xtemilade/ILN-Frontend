-- Migration 005: add unsubscribe_token column to reminder_preferences (#1401).
--
-- The column stores a per-row random nonce (32-byte hex, 64 chars). The
-- HMAC-SHA256 token embedded in unsubscribe links is derived from this nonce
-- plus UNSUBSCRIBE_TOKEN_SECRET, so the nonce itself is never transmitted.
--
-- The column is nullable on creation so the migration runs without backfilling
-- every existing row upfront. The application code lazily assigns a nonce the
-- next time a reminder is sent for each preference row. Old rows without a
-- nonce simply won't have a working unsubscribe link until the next email is
-- sent; this is a safe degradation path.
--
-- Rotating the nonce (re-subscribe flow) automatically invalidates any
-- previously emailed links without requiring a separate token revocation table.

alter table public.reminder_preferences
  add column if not exists unsubscribe_token text;
