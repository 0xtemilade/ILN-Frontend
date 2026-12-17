-- One-time fix-up for databases migrated before 002_sep10_auth_challenges.sql was renumbered
-- to 003. Run it once, before generating SQL with `pnpm run db:migrate`. It only touches the
-- tracking table, and running it again (or on an unaffected database) changes nothing.
--
-- Two files used to share version 002, so the single 002 row may carry the name of one and the
-- checksum of the other when both were applied. A file counts as applied when either matches.
begin;

lock table public._schema_migrations in share row exclusive mode;

do $$
declare
  frequency_checksum constant text := '20739f1e4de23c8c290d22e6fcac93f2402a17dfad7b77b6ad40c41a9b318d31';
  sep10_checksum constant text := 'eedb48f1c413d32197c944c6cfad135012cae352ae9eb4c922bb2cc4b35724ec';
  recorded public._schema_migrations%rowtype;
begin
  select * into recorded from public._schema_migrations where version = '002';
  if not found
     or not (recorded.name = 'sep10_auth_challenges' or recorded.checksum = sep10_checksum) then
    raise notice 'Version 002 does not track sep10_auth_challenges, nothing to fix';
    return;
  end if;

  insert into public._schema_migrations (version, name, checksum, applied_at)
  values ('003', 'sep10_auth_challenges', sep10_checksum, recorded.applied_at)
  on conflict (version) do nothing;

  if recorded.name = 'add_reminder_frequency_column' or recorded.checksum = frequency_checksum then
    update public._schema_migrations
       set name = 'add_reminder_frequency_column', checksum = frequency_checksum
     where version = '002';
  else
    -- Only the SEP-10 file was applied: free 002 so the reminder migration becomes pending.
    delete from public._schema_migrations where version = '002';
  end if;
end
$$;

commit;
