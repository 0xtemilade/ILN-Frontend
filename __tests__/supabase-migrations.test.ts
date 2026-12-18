import { afterEach, describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  discoverMigrations,
  calculateChecksum,
  generateBootstrapSql,
  generateChecksumGuardSql,
  generateUpSql,
  generateDownSql,
  parseAppliedState,
  planMigrations,
  verifyMigrations,
  MIGRATIONS_DIR,
} from '../scripts/migrate-supabase.mjs';

const SCRIPT = path.resolve('scripts/migrate-supabase.mjs');
const APPLIED_001 = path.resolve('__tests__/fixtures/applied-001.json');
const tempDirs: string[] = [];

/** Create a throwaway project root containing `supabase/migrations` with the given files. */
function createProject(files: Record<string, string>) {
  const root = mkdtempSync(path.join(tmpdir(), 'iln-migrations-'));
  tempDirs.push(root);
  const dir = path.join(root, 'supabase', 'migrations');
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content);
  }
  return { root, dir };
}

function runCli(args: string[], cwd = process.cwd()) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8' });
}

const appliedRows = (versions: string[]) =>
  discoverMigrations(MIGRATIONS_DIR)
    .filter((m) => versions.includes(m.version))
    .map((m) => ({ version: m.version, checksum: m.upChecksum }));

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('Supabase Rollback-Safe Migrations', () => {
  describe('discoverMigrations', () => {
    it('should discover all forward migrations and match their corresponding rollback scripts', () => {
      const migrations = discoverMigrations(MIGRATIONS_DIR);

      expect(migrations.length).toBeGreaterThanOrEqual(2);

      const m001 = migrations.find((m) => m.version === '001');
      expect(m001).toBeDefined();
      expect(m001?.name).toBe('init_reminders');
      expect(m001?.hasRollback).toBe(true);
      expect(m001?.downFile).toBe('001_init_reminders.down.sql');
      expect(m001?.upContent).toContain('create table if not exists public.reminder_preferences');
      expect(m001?.downContent).toContain('drop table if exists public.reminder_preferences');

      const m002 = migrations.find((m) => m.version === '002');
      expect(m002).toBeDefined();
      expect(m002?.name).toBe('add_reminder_frequency_column');
      expect(m002?.hasRollback).toBe(true);
      expect(m002?.downFile).toBe('002_add_reminder_frequency_column.down.sql');
    });

    it('should calculate unique SHA-256 checksums for migrations', () => {
      const migrations = discoverMigrations(MIGRATIONS_DIR);
      for (const m of migrations) {
        expect(m.upChecksum).toMatch(/^[a-f0-9]{64}$/);
        expect(m.downChecksum).toMatch(/^[a-f0-9]{64}$/);
      }
    });
  });

  describe('verifyMigrations', () => {
    it('should pass verification when every migration has an up and down pair', () => {
      const result = verifyMigrations(MIGRATIONS_DIR);

      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.count).toBeGreaterThanOrEqual(2);
    });

    it('rejects two migrations that share a version, including zero-padded spellings', () => {
      const { dir } = createProject({
        '001_a.sql': 'select 1;',
        '001_a.down.sql': 'select 1;',
        '001_b.sql': 'select 2;',
        '001_b.down.sql': 'select 2;',
        '1_c.sql': 'select 3;',
        '1_c.down.sql': 'select 3;',
      });

      const result = verifyMigrations(dir);

      expect(result.valid).toBe(false);
      expect(result.errors).toEqual([
        'Duplicate migration version 001: 001_a.sql and 001_b.sql',
        'Duplicate migration version 1: 001_a.sql and 1_c.sql',
      ]);
    });

    it('rejects a migration without a rollback script', () => {
      const { dir } = createProject({ '001_a.sql': 'select 1;' });
      expect(verifyMigrations(dir).errors).toEqual([
        'Missing rollback script for migration: 001_a.sql (expected 001_a.down.sql)',
      ]);
    });
  });

  describe('planMigrations', () => {
    const migrations = discoverMigrations(MIGRATIONS_DIR);

    it('returns only migrations missing from the applied state', () => {
      const { pending } = planMigrations(migrations, appliedRows(['001', '003']));
      expect(pending.map((m) => m.version)).not.toContain('001');
      expect(pending.map((m) => m.version)).not.toContain('003');
      expect(pending[0]?.version).toBe('002');
    });

    it('rolls back the highest applied version rather than the last local file', () => {
      expect(planMigrations(migrations, appliedRows(['002', '001'])).rollbackTarget?.version).toBe(
        '002'
      );
      expect(planMigrations(migrations, []).rollbackTarget).toBeNull();
    });

    it('orders versions numerically', () => {
      const { dir } = createProject({
        '9_a.sql': 'select 1;',
        '9_a.down.sql': 'select 1;',
        '10_b.sql': 'select 2;',
        '10_b.down.sql': 'select 2;',
      });
      const local = discoverMigrations(dir);
      const applied = local.map((m) => ({ version: m.version, checksum: m.upChecksum }));
      expect(planMigrations(local, applied).rollbackTarget?.version).toBe('10');
    });

    it('fails when an applied migration was edited or is missing locally', () => {
      const checksum = 'a'.repeat(64);
      expect(() => planMigrations(migrations, [{ version: '001', checksum }])).toThrow(
        /Checksum mismatch for applied migration 001_init_reminders\.sql/
      );
      expect(() => planMigrations(migrations, [{ version: '999', checksum }])).toThrow(
        /999 does not exist in this checkout/
      );
    });
  });

  describe('parseAppliedState', () => {
    it('accepts exported rows and an empty tracking table', () => {
      const rows = appliedRows(['001']);
      expect(parseAppliedState(JSON.stringify(rows))).toEqual(rows);
      expect(parseAppliedState('null')).toEqual([]);
    });

    it.each([
      ['malformed JSON', '{'],
      ['a non-array', '{"version":"001"}'],
      ['a row without a checksum', '[{"version":"001"}]'],
    ])('rejects %s', (_label, input) => {
      expect(() => parseAppliedState(input)).toThrow();
    });
  });

  describe('CLI', () => {
    it('prints only migrations after 001 when 001 is applied', () => {
      const result = runCli(['up', '--applied', APPLIED_001]);
      expect(result.status).toBe(0);
      expect(result.stdout).not.toContain('Migration Up: 001_');
      expect(result.stdout).toContain('Migration Up: 002_');
      expect(result.stdout).toContain('Migration Up: 003_');
      // Drift in the already-applied 001 must still abort the pending migrations.
      expect(result.stdout).toContain(`('001', '${appliedRows(['001'])[0]!.checksum}')`);
    });

    it('targets the applied version on down and refuses to guess without applied state', () => {
      const result = runCli(['down', '--applied', APPLIED_001]);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('Target Version: 001');

      const blind = runCli(['down']);
      expect(blind.status).toBe(1);
      expect(blind.stdout).toBe('');
      expect(blind.stderr).toContain('down requires --applied');
    });

    it.each(['verify', 'up', 'down', 'dry-run'])(
      'exits non-zero without emitting SQL when verification fails: %s',
      (command) => {
        const { root } = createProject({
          '001_a.sql': 'select 1;',
          '001_a.down.sql': 'select 1;',
          '001_b.sql': 'select 2;',
          '001_b.down.sql': 'select 2;',
        });
        const result = runCli([command], root);
        expect(result.status).toBe(1);
        expect(result.stdout).toBe('');
        expect(result.stderr).toContain('Duplicate migration version 001');
      }
    );
  });

  describe('renumber-002 fix-up', () => {
    it('uses the checksums of the current 002 and 003 migrations', () => {
      const sql = readFileSync('supabase/fixups/renumber-002-sep10-auth-challenges.sql', 'utf8');
      for (const { checksum } of appliedRows(['002', '003'])) {
        expect(sql).toContain(checksum);
      }
    });
  });

  describe('generateBootstrapSql', () => {
    it('should create the schema migrations tracking table with proper columns', () => {
      const sql = generateBootstrapSql();

      expect(sql).toContain('create table if not exists public._schema_migrations');
      expect(sql).toContain('version text primary key');
      expect(sql).toContain('checksum text not null');
      expect(sql).toContain('applied_at timestamptz');
    });
  });

  describe('generateUpSql & generateDownSql (Dry-Run Simulation)', () => {
    it('should wrap forward migration in a transaction and record migration state', () => {
      const migrations = discoverMigrations(MIGRATIONS_DIR);
      const m002 = migrations.find((m) => m.version === '002');
      expect(m002).toBeDefined();

      const upSql = generateUpSql(m002!);

      expect(upSql).toMatch(/^-- ============================================================/);
      expect(upSql).toContain('begin;');
      expect(upSql).toContain('add column if not exists reminder_frequency');
      expect(upSql).toContain(
        'insert into public._schema_migrations (version, name, checksum, applied_at)'
      );
      expect(upSql).toContain("values ('002', 'add_reminder_frequency_column'");
      expect(upSql).toContain('commit;');
    });

    it('never overwrites a recorded checksum and aborts when it differs', () => {
      const [m001, m002] = discoverMigrations(MIGRATIONS_DIR);
      const upSql = generateUpSql(m002!, [m001!, m002!]);

      expect(upSql).not.toContain('on conflict');
      expect(upSql).toContain(generateChecksumGuardSql([m001!, m002!]));
      expect(upSql).toContain('where applied.checksum <> expected.checksum');
      expect(upSql).toContain("raise exception 'Checksum mismatch");
      expect(upSql).toContain(
        "if exists (select 1 from public._schema_migrations where version = '002')"
      );
      // The guard has to run before the migration body.
      expect(upSql.indexOf('raise exception')).toBeLessThan(upSql.indexOf('alter table'));
    });

    it('should wrap rollback migration in a transaction and remove migration state', () => {
      const migrations = discoverMigrations(MIGRATIONS_DIR);
      const m002 = migrations.find((m) => m.version === '002');
      expect(m002).toBeDefined();

      const downSql = generateDownSql(m002!);

      expect(downSql).toMatch(/^-- ============================================================/);
      expect(downSql).toContain('begin;');
      expect(downSql).toContain('drop column if exists reminder_frequency;');
      expect(downSql).toContain("delete from public._schema_migrations where version = '002';");
      expect(downSql).toContain('commit;');
    });

    it('should throw an error when generating rollback for a migration without a down file', () => {
      const mockMigration = {
        version: '999',
        name: 'test_no_down',
        upFile: '999_test.sql',
        upPath: '/tmp/999_test.sql',
        upContent: 'create table foo (id int);',
        upChecksum: 'abc',
        downFile: null,
        downPath: null,
        downContent: null,
        downChecksum: null,
        hasRollback: false,
      };

      expect(() => generateDownSql(mockMigration)).toThrow(
        /does not have a corresponding rollback script/
      );
    });
  });
});
