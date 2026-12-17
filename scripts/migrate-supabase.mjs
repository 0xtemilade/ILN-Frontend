import { readFileSync, readdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = process.cwd();
export const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
export const SCHEMA_TABLE = 'public._schema_migrations';

/**
 * Calculate SHA-256 checksum of file content
 */
export function calculateChecksum(content) {
  return crypto.createHash('sha256').update(content.trim()).digest('hex');
}

/** Versions are compared numerically so `10` sorts after `9` and `2` equals `002`. */
function compareVersions(a, b) {
  return Number(a) - Number(b);
}

const quoteSql = (value) => `'${String(value).replaceAll("'", "''")}'`;

/**
 * Discover all valid up and down migration files in the migrations directory
 */
export function discoverMigrations(migrationsDir = MIGRATIONS_DIR) {
  if (!existsSync(migrationsDir)) {
    return [];
  }

  const files = readdirSync(migrationsDir);
  const upFiles = files.filter(
    (f) => f.endsWith('.sql') && !f.endsWith('.down.sql') && !f.endsWith('.rollback.sql')
  );

  const migrations = [];

  for (const upFile of upFiles.sort()) {
    const match = upFile.match(/^(\d+)_(.*)\.sql$/);
    if (!match) continue;

    const version = match[1];
    const name = match[2];
    const upPath = path.join(migrationsDir, upFile);
    const upContent = readFileSync(upPath, 'utf8');

    // Look for matching down/rollback file
    const downFileName = `${version}_${name}.down.sql`;
    const downPath = path.join(migrationsDir, downFileName);
    const hasDown = existsSync(downPath);
    const downContent = hasDown ? readFileSync(downPath, 'utf8') : null;

    migrations.push({
      version,
      name,
      upFile,
      upPath,
      upContent,
      upChecksum: calculateChecksum(upContent),
      downFile: hasDown ? downFileName : null,
      downPath: hasDown ? downPath : null,
      downContent,
      downChecksum: downContent ? calculateChecksum(downContent) : null,
      hasRollback: hasDown,
    });
  }

  return migrations.sort(
    (a, b) => compareVersions(a.version, b.version) || a.upFile.localeCompare(b.upFile)
  );
}

/**
 * Generate bootstrap SQL for the migrations tracking table
 */
export function generateBootstrapSql() {
  return `
-- Schema migrations tracking table
create table if not exists ${SCHEMA_TABLE} (
  version text primary key,
  name text not null,
  checksum text not null,
  applied_at timestamptz not null default now()
);
`.trim();
}

/**
 * Generate a block that aborts the surrounding transaction when a version recorded in the
 * tracking table was applied from different file content than the local checkout.
 */
export function generateChecksumGuardSql(migrations) {
  const expected = migrations
    .map((m) => `(${quoteSql(m.version)}, ${quoteSql(m.upChecksum)})`)
    .join(',\n      ');

  return `
do $iln_guard$
declare
  drifted text;
begin
  select string_agg(applied.version, ', ' order by applied.version)
    into drifted
    from ${SCHEMA_TABLE} applied
    join (values
      ${expected}
    ) as expected (version, checksum) on expected.version = applied.version
   where applied.checksum <> expected.checksum;

  if drifted is not null then
    raise exception 'Checksum mismatch for applied migration(s): %. See docs/supabase-setup.md.', drifted;
  end if;
end
$iln_guard$;
`.trim();
}

/**
 * Generate transactional UP migration SQL.
 *
 * The migration body runs only when its version is not recorded yet, so executing the same
 * output twice is a no-op. `knownMigrations` is every local migration whose checksum must
 * still match; the guard is repeated per transaction because SQL clients such as psql carry
 * on with the next transaction after one aborts.
 */
export function generateUpSql(migration, knownMigrations = [migration]) {
  const body = migration.upContent.trim();
  const tag = `$iln_migration_${migration.version}$`;
  if (body.includes(tag)) {
    throw new Error(`Migration ${migration.upFile} must not contain the reserved tag ${tag}`);
  }

  return `
-- ============================================================
-- Migration Up: ${migration.upFile}
-- Checksum: ${migration.upChecksum}
-- ============================================================
begin;

lock table ${SCHEMA_TABLE} in share row exclusive mode;

${generateChecksumGuardSql(knownMigrations)}

do $iln_apply$
begin
  if exists (select 1 from ${SCHEMA_TABLE} where version = ${quoteSql(migration.version)}) then
    raise notice 'Migration ${migration.version} is already applied, skipping';
    return;
  end if;

  execute ${tag}
${body}
${tag};

  insert into ${SCHEMA_TABLE} (version, name, checksum, applied_at)
  values (${quoteSql(migration.version)}, ${quoteSql(migration.name)}, ${quoteSql(migration.upChecksum)}, now());
end
$iln_apply$;

commit;
`.trim();
}

/**
 * Generate transactional DOWN / Rollback migration SQL. Aborts unless the target is still the
 * highest applied version at execution time.
 */
export function generateDownSql(migration) {
  if (!migration.hasRollback || !migration.downContent) {
    throw new Error(`Migration ${migration.upFile} does not have a corresponding rollback script`);
  }

  return `
-- ============================================================
-- Migration Rollback (Down): ${migration.downFile}
-- Target Version: ${migration.version}
-- ============================================================
begin;

lock table ${SCHEMA_TABLE} in share row exclusive mode;

do $iln_guard$
declare
  latest text;
begin
  select version into latest from ${SCHEMA_TABLE} order by version::numeric desc limit 1;
  if latest is distinct from ${quoteSql(migration.version)} then
    raise exception 'Refusing to roll back ${migration.version}: latest applied migration is %', coalesce(latest, 'none');
  end if;
end
$iln_guard$;

${generateChecksumGuardSql([migration])}

${migration.downContent.trim()}

delete from ${SCHEMA_TABLE} where version = '${migration.version}';

commit;
`.trim();
}

/**
 * Parse the applied state exported with
 * `select version, checksum from public._schema_migrations` (a JSON array of rows).
 */
export function parseAppliedState(json) {
  let rows;
  try {
    rows = JSON.parse(json);
  } catch (error) {
    throw new Error(`Applied state is not valid JSON: ${error.message}`);
  }
  // `select json_agg(...)` returns SQL NULL when the tracking table is empty.
  if (rows === null) return [];
  if (!Array.isArray(rows)) {
    throw new Error('Applied state must be a JSON array of { version, checksum } rows');
  }

  const seen = new Set();
  for (const row of rows) {
    if (!/^\d+$/.test(row?.version) || !/^[a-f0-9]{64}$/.test(row?.checksum)) {
      throw new Error(
        `Invalid applied-state row (expected string "version" and SHA-256 "checksum"): ${JSON.stringify(row)}`
      );
    }
    if (seen.has(row.version)) {
      throw new Error(`Applied state lists version ${row.version} more than once`);
    }
    seen.add(row.version);
  }
  return rows;
}

/**
 * Compare local migrations with the applied state. Throws when an applied migration was edited
 * afterwards or is missing from this checkout, because no safe plan can be derived from either.
 */
export function planMigrations(migrations, applied) {
  const local = new Map(migrations.map((m) => [m.version, m]));
  const problems = [];

  for (const row of applied) {
    const migration = local.get(row.version);
    if (!migration) {
      problems.push(`Applied migration ${row.version} does not exist in this checkout`);
    } else if (migration.upChecksum !== row.checksum) {
      problems.push(
        `Checksum mismatch for applied migration ${migration.upFile}: ` +
          `recorded ${row.checksum.slice(0, 12)}, local ${migration.upChecksum.slice(0, 12)}`
      );
    }
  }
  if (problems.length > 0) {
    throw new Error(`${problems.join('\n  - ')}\nSee "Checksum mismatches" in docs/supabase-setup.md`);
  }

  const appliedVersions = new Set(applied.map((row) => row.version));
  const appliedMigrations = migrations.filter((m) => appliedVersions.has(m.version));
  return {
    pending: migrations.filter((m) => !appliedVersions.has(m.version)),
    // `migrations` is sorted by version, so the last applied entry is the highest one.
    rollbackTarget: appliedMigrations.at(-1) ?? null,
  };
}

/**
 * Verify that all migrations have valid rollback scripts and valid syntax
 */
export function verifyMigrations(migrationsDir = MIGRATIONS_DIR) {
  const migrations = discoverMigrations(migrationsDir);
  const errors = [];
  const warnings = [];

  if (migrations.length === 0) {
    errors.push('No migration files found in supabase/migrations directory.');
  }

  const fileByVersion = new Map();
  for (const m of migrations) {
    const key = Number(m.version);
    if (fileByVersion.has(key)) {
      errors.push(
        `Duplicate migration version ${m.version}: ${fileByVersion.get(key)} and ${m.upFile}`
      );
    } else {
      fileByVersion.set(key, m.upFile);
    }

    if (!m.hasRollback) {
      errors.push(`Missing rollback script for migration: ${m.upFile} (expected ${m.version}_${m.name}.down.sql)`);
    } else if (!m.downContent || m.downContent.trim().length === 0) {
      errors.push(`Rollback script is empty: ${m.downFile}`);
    }

    if (!m.upContent || m.upContent.trim().length === 0) {
      errors.push(`Migration script is empty: ${m.upFile}`);
    }
  }

  return {
    valid: errors.length === 0,
    count: migrations.length,
    migrations,
    errors,
    warnings,
  };
}

function readAppliedState(args) {
  const index = args.indexOf('--applied');
  if (index === -1) return null;
  const file = args[index + 1];
  if (!file) throw new Error('--applied requires a path to a JSON file');
  return parseAppliedState(readFileSync(path.resolve(file), 'utf8'));
}

/** Build the SQL for `up`. Without applied state, the runtime guards skip applied versions. */
function buildUpSql(migrations, applied) {
  const { pending } = planMigrations(migrations, applied ?? []);
  const statements =
    pending.length > 0
      ? pending.map((m) => generateUpSql(m, migrations))
      : ['-- No pending migrations', generateChecksumGuardSql(migrations)];
  return [generateBootstrapSql(), ...statements].join('\n\n');
}

/** Build the SQL for `down`, which always needs to know what is applied. */
function buildDownSql(migrations, applied) {
  if (applied === null) {
    throw new Error(
      'down requires --applied <file> to select the most recently applied migration. ' +
        'See "Exporting the applied state" in docs/supabase-setup.md'
    );
  }
  const { rollbackTarget } = planMigrations(migrations, applied);
  return rollbackTarget ? generateDownSql(rollbackTarget) : '-- No applied migrations to roll back';
}

/**
 * CLI Entry point
 *
 * SQL is written to stdout and everything else to stderr, so `up` and `down` can be redirected
 * to a file or piped to psql.
 */
async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || 'status';

  console.error('🐘 Supabase Rollback-Safe Migration Manager\n');

  const verification = verifyMigrations();
  const applied = readAppliedState(args);

  if (!verification.valid) {
    console.error('❌ Migration verification failed:');
    for (const err of verification.errors) {
      console.error(`  - ${err}`);
    }
    if (command !== 'status') process.exit(1);
  }

  if (command === 'verify') {
    console.log(`✅ All ${verification.count} migrations have verified forward & rollback scripts.`);
    for (const m of verification.migrations) {
      console.log(`  ✓ [${m.version}] ${m.name} -> up: ${m.upFile} | down: ${m.downFile}`);
    }
    return;
  }

  if (command === 'status') {
    const appliedVersions = applied && new Set(applied.map((row) => row.version));
    console.log(`Discovered ${verification.migrations.length} local migrations:\n`);
    for (const m of verification.migrations) {
      const rollbackBadge = m.hasRollback ? '✅ Rollback Ready' : '❌ Missing Rollback';
      console.log(`  Version ${m.version}: ${m.name}`);
      console.log(`    Up:       ${m.upFile} (SHA256: ${m.upChecksum.slice(0, 12)}...)`);
      console.log(`    Down:     ${m.downFile || 'NONE'} (${rollbackBadge})`);
      if (appliedVersions) {
        console.log(`    State:    ${appliedVersions.has(m.version) ? 'applied' : 'pending'}`);
      }
      console.log('');
    }

    console.log('To dry-run or view execution SQL:');
    console.log('  pnpm run db:dry-run up --applied applied.json');
    console.log('  pnpm run db:dry-run down --applied applied.json');
    // Surface drift in `status` as well, after the listing needed to diagnose it.
    if (applied) planMigrations(verification.migrations, applied);
    return;
  }

  const direction = command === 'dry-run' ? (args.slice(1).find((arg) => arg === 'up' || arg === 'down') ?? 'up') : command;
  if (direction !== 'up' && direction !== 'down') {
    throw new Error(`Unknown command or direction: ${direction}`);
  }

  const sql =
    direction === 'up'
      ? buildUpSql(verification.migrations, applied)
      : buildDownSql(verification.migrations, applied);

  if (command === 'dry-run') {
    console.error(`=== Dry-Run Migration Plan (${direction.toUpperCase()}) ===\n`);
  } else {
    console.error(`ℹ️ Executing ${direction.toUpperCase()} in SQL generation mode.`);
    console.error('Execute the following SQL in your Supabase SQL Editor or via psql:\n');
  }
  if (direction === 'up' && applied === null) {
    console.error(
      'No --applied state supplied: printing every migration. Versions already recorded in the database are skipped at execution time.\n'
    );
  }
  console.log(sql);
}

const isDirectRun =
  process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);

if (isDirectRun) {
  main().catch((err) => {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  });
}
