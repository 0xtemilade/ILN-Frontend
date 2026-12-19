#!/usr/bin/env node
/** Refresh the frontend-reference column of the pinned contract entry-point matrix. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import prettier from 'prettier';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, 'contracts/invoice-liquidity-entrypoints.json'), 'utf8')
);
const outputPath = path.join(root, 'docs/contract-coverage-matrix.md');
const statuses = new Set([
  'supported',
  'planned',
  'admin-only via CLI',
  'intentionally unsupported',
]);
const names = new Set();
for (const row of manifest.entrypoints) {
  if (names.has(row.name) || !statuses.has(row.status) || !row.access || !row.ui || !row.notes) {
    throw new Error(`Incomplete or duplicate contract matrix entry: ${row.name}`);
  }
  if (row.status === 'planned' && !/https:\/\/github\.com\/[^)]+\/issues\/\d+/.test(row.notes)) {
    throw new Error(`Planned entry ${row.name} needs an issue link`);
  }
  names.add(row.name);
}

function walk(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return walk(absolute);
    if (!/\.[jt]sx?$/.test(entry.name)) return [];
    if (/(?:\.test|\.spec|\.stories)\.[jt]sx?$/.test(entry.name)) return [];
    if (/Fixtures\.[jt]sx?$/.test(entry.name)) return [];
    if (absolute.includes(`${path.sep}__tests__${path.sep}`)) return [];
    if (absolute.includes(`${path.sep}test-utils${path.sep}`)) return [];
    if (entry.name === 'transactionPattern.ts') return []; // Preview schema is not a builder.
    return [absolute];
  });
}

const files = [...walk(path.join(root, 'src')), ...walk(path.join(root, 'app'))].sort((a, b) => {
  const priority = (file) => (/\/lib\/|\/utils\//.test(file) ? 0 : 1);
  return priority(a) - priority(b) || a.localeCompare(b);
});

const sources = files.map((absolute) => ({
  file: path.relative(root, absolute),
  text: fs.readFileSync(absolute, 'utf8'),
}));

function findBuilder(text, index) {
  const before = text.slice(0, index);
  const declarations = [...before.matchAll(/(?:export\s+)?(?:async\s+)?function\s+(\w+)\s*\(/g)];
  declarations.sort((a, b) => a.index - b.index);
  return declarations.at(-1)?.[1] ?? 'module';
}

function references(name) {
  const matches = [];
  const literal = new RegExp(
    `(?:functionName|function)\\s*:\\s*['\"\x60]${name}['\"\x60]|buildReadTransaction\\s*\\(\\s*CONTRACT_ID\\s*,\\s*['\"\x60]${name}['\"\x60]`,
    'g'
  );
  for (const source of sources) {
    const match = literal.exec(source.text);
    literal.lastIndex = 0;
    if (!match) continue;
    matches.push(`${source.file}:${findBuilder(source.text, match.index)}`);
  }
  return matches.length ? matches.slice(0, 2).join(', ') : 'not used';
}

const sourceUrl = `https://github.com/${manifest.source}/blob/${manifest.commit}/${manifest.path}`;
const lines = [
  '# Frontend contract entry-point coverage matrix',
  '',
  `Source: [invoice liquidity contract at \`${manifest.commit}\`](${sourceUrl}). The manifest in \`contracts/invoice-liquidity-entrypoints.json\` records the public functions at this pin.`,
  '',
  'The reference column is generated from string literals in production `src/` and `app/` files. A reference shows source presence, not ABI conformance or a successful on-chain flow. Access labels are a source-level summary; the contract remains authoritative. Status and UI mapping are maintained in the manifest and need maintainer review when the contract changes.',
  '',
  '| Entry point | Access | Frontend builder or reference | UI surface | Status | Notes |',
  '| --- | --- | --- | --- | --- | --- |',
];
for (const row of manifest.entrypoints) {
  const values = [
    `[\`${row.name}\`](${sourceUrl}#L${row.line})`,
    row.access,
    references(row.name),
    row.ui,
    row.status,
    row.notes,
  ];
  lines.push(`| ${values.map((value) => String(value).replaceAll('|', '\\|')).join(' | ')} |`);
}
const generated = await prettier.format(`${lines.join('\n')}\n`, { filepath: outputPath });
if (process.argv.includes('--check')) {
  if (!fs.existsSync(outputPath) || fs.readFileSync(outputPath, 'utf8') !== generated) {
    console.error(
      'Contract coverage matrix is out of date. Run node scripts/contract-coverage-matrix.mjs'
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `Contract coverage matrix is current (${manifest.entrypoints.length} entry points).\n`
    );
  }
} else {
  fs.writeFileSync(outputPath, generated);
  process.stdout.write(
    `Updated ${path.relative(root, outputPath)} (${manifest.entrypoints.length} entry points).\n`
  );
}
