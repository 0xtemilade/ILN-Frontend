-- Rollback for migration 005: remove unsubscribe_token column (#1401).
alter table public.reminder_preferences
  drop column if exists unsubscribe_token;
