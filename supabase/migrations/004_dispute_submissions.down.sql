-- Rollback for 004_dispute_submissions.sql
-- Export public.dispute_submissions first: dropping it deletes every accepted dispute record.
-- The `dispute-evidence` bucket is kept on purpose so that uploaded evidence is never deleted
-- by a schema rollback. Remove it from the Supabase dashboard once its contents are archived.

drop table if exists public.dispute_submissions;
