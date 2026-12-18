# Supabase setup for local development

The frontend uses Supabase for the payer reminder opt-in flow. The browser hook in [src/hooks/useLPSettings.ts](../src/hooks/useLPSettings.ts) writes to the `reminder_preferences` table, while the server route in [app/api/reminders/route.ts](../app/api/reminders/route.ts) reads from `reminder_preferences` and writes to `sent_reminders` through the admin client.

## Expected schema

The current implementation expects two tables:

### `public.reminder_preferences`

| Column       | Type          | Notes                                                              |
| ------------ | ------------- | ------------------------------------------------------------------ |
| `address`    | `text`        | Primary key; stores the wallet address that opted in to reminders. |
| `email`      | `text`        | Required email address for reminder delivery.                      |
| `enabled`    | `boolean`     | Defaults to `true`; the unsubscribe flow flips this to `false`.    |
| `updated_at` | `timestamptz` | Defaults to `now()` and is refreshed on each upsert.               |

### `public.sent_reminders`

| Column       | Type          | Notes                                                           |
| ------------ | ------------- | --------------------------------------------------------------- |
| `id`         | `uuid`        | Default `gen_random_uuid()`; primary key.                       |
| `invoice_id` | `text`        | The invoice identifier used to avoid duplicate reminder emails. |
| `milestone`  | `int`         | Expected values are `24` or `72`.                               |
| `sent_at`    | `timestamptz` | Timestamp of the reminder dispatch.                             |
| `email`      | `text`        | The address that received the reminder.                         |

### Indexes and constraints

- `idx_sent_reminders_invoice_milestone` on `(invoice_id, milestone)` to avoid duplicate sends for the same reminder window.
- `milestone` should be limited to `24` or `72` for the current reminder logic.

## Migration & Rollback Strategy (Issue 689)

To ensure zero-downtime releases and safe recovery if a frontend deployment must be rolled back, all database schema changes follow a **strict paired migration and rollback model**:

1. **Versioned Up/Down Pairs**: Every schema change in `supabase/migrations/` must have both a forward migration (`<version>_<name>.sql`) and a rollback migration (`<version>_<name>.down.sql`).
2. **Schema Tracking Table**: Migrations record their execution state in `public._schema_migrations` (version, name, SHA256 checksum, applied_at).
3. **Transactional Execution**: Migrations are wrapped in `BEGIN; ... COMMIT;` blocks to ensure atomic changes.
4. **Unique Versions**: Each version number belongs to exactly one migration. `pnpm run db:verify` enforces this and the up/down pairing in CI on every pull request, and the other commands refuse to emit SQL while it fails.
5. **Immutable After Apply**: Never edit a migration that has been applied anywhere. The generated SQL aborts when the checksum recorded in the database differs from the local file.

The tool only generates SQL. It never connects to a database, so it needs no credentials.

### Available Migration Commands

| Command                                           | Purpose                                                                        |
| :------------------------------------------------ | :----------------------------------------------------------------------------- |
| `pnpm run db:status [--applied applied.json]`     | List migrations, rollback readiness and, with applied state, what is pending   |
| `pnpm run db:verify`                              | Fail on duplicate versions and on missing or empty migration/rollback scripts  |
| `pnpm run db:migrate [--applied applied.json]`    | Generate the SQL for pending migrations                                        |
| `pnpm run db:rollback --applied applied.json`     | Generate the SQL that rolls back the highest applied version                   |
| `pnpm run db:dry-run up\|down [--applied <file>]` | Same output as `db:migrate` / `db:rollback`, labeled as a plan                 |

SQL goes to stdout and messages to stderr. To save the SQL, call the script directly so that pnpm's own output is not included: `node scripts/migrate-supabase.mjs up --applied applied.json > up.sql`.

### Exporting the applied state

Run this in the SQL Editor (or with `psql -At`) and save the result as `applied.json`:

```sql
select json_agg(json_build_object('version', version, 'checksum', checksum) order by version)
from public._schema_migrations;
```

- `up` emits only the migrations missing from that file. Without `--applied` it emits all of them, and each one is skipped at execution time if the database already records its version, so running the output twice is a no-op.
- `down` requires `--applied`. The generated SQL aborts if its target is no longer the latest applied version.

### Checksum mismatches

A mismatch means an applied migration was edited afterwards, so the database may not match the file. Restore the original file from Git and put the change in a new migration. Update the recorded checksum by hand only after confirming that the live schema matches the edited file.

### One-time fix-up: SEP-10 migration renumbered from 002 to 003

`002_sep10_auth_challenges.sql` shared its version with `002_add_reminder_frequency_column.sql` and is now `003_sep10_auth_challenges.sql`. Its content is unchanged. The tracking table held a single `002` row for both files, so databases that recorded the SEP-10 migration under `002` report a checksum mismatch until you run [renumber-002-sep10-auth-challenges.sql](../supabase/fixups/renumber-002-sep10-auth-challenges.sql) once. The script detects which of the two files were applied and is safe to run on any environment that has the tracking table.

---

## Zero-Downtime Schema Evolution Guidelines

When updating the Supabase schema alongside frontend features, adhere to the **Expand and Contract pattern**:

1. **Step 1 — Expand (Additive Changes)**:
   - Add new columns as nullable or with sensible defaults (e.g. `002_add_reminder_frequency_column.sql`).
   - Create new tables or non-blocking indexes (`CREATE INDEX CONCURRENTLY` where applicable).
   - Old frontend code continues to function without errors.
2. **Step 2 — Deploy & Verify Frontend**:
   - Deploy new frontend version to Staging preview and run read-only smoke checks (`e2e/mainnet-smoke.spec.ts`).
   - Promote to Production via the manual promotion gate.
3. **Step 3 — Contract (Cleanup)**:
   - In a later release after the old version is fully decommissioned, remove deprecated columns or backfill data.

---

## Incident Rollback Playbook

If a frontend release must be rolled back due to a critical incident (SEV-1):

1. **Frontend Rollback First**:
   - Execute `vercel rollback` to immediately restore the last known-good frontend deployment (see [docs/incident-response.md](./incident-response.md)).
   - Because of the Expand pattern, the previous frontend code remains fully compatible with the additive database schema.
2. **Database Rollback (If Required)**:
   - [Export the applied state](#exporting-the-applied-state) to `applied.json`.
   - Generate the rollback script: `pnpm run db:rollback --applied applied.json`
   - Review the generated SQL in the terminal.
   - Execute the rollback SQL in the Supabase Dashboard SQL Editor or via `psql`.
   - Verify table structure: `SELECT * FROM public._schema_migrations;`

---

## Migration History

| Version | Migration Script | Rollback Script | Purpose |
| :--- | :--- | :--- | :--- |
| `001` | [001_init_reminders.sql](../supabase/migrations/001_init_reminders.sql) | [001_init_reminders.down.sql](../supabase/migrations/001_init_reminders.down.sql) | Initial tables for reminder preferences & sent logs |
| `002` | [002_add_reminder_frequency_column.sql](../supabase/migrations/002_add_reminder_frequency_column.sql) | [002_add_reminder_frequency_column.down.sql](../supabase/migrations/002_add_reminder_frequency_column.down.sql) | Additive reminder frequency preference field |
| `003` | [003_sep10_auth_challenges.sql](../supabase/migrations/003_sep10_auth_challenges.sql) | [003_sep10_auth_challenges.down.sql](../supabase/migrations/003_sep10_auth_challenges.down.sql) | One-time SEP-10 challenge store |
| `004` | [004_dispute_submissions.sql](../supabase/migrations/004_dispute_submissions.sql) | [004_dispute_submissions.down.sql](../supabase/migrations/004_dispute_submissions.down.sql) | Dispute records and private evidence bucket |
