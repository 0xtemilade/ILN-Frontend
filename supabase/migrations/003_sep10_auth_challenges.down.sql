-- Rollback for 003_sep10_auth_challenges.sql
-- Drops the SEP-10 challenge store. Outstanding challenges (five-minute TTL) are
-- discarded and /api/auth/* returns an explicit error until 003 is re-applied, so
-- roll back any frontend release that depends on SEP-10 sessions first.

drop table if exists public.sep10_auth_challenges;
