import fs from 'node:fs';
import path from 'node:path';

const dir = path.join(process.cwd(), '.github', 'workflows');
const defaultBranch = 'dev';
const allow = new Set(['workflow-lint.yml']);
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
const failures = [];

for (const file of files) {
  if (allow.has(file)) continue;
  const text = fs.readFileSync(path.join(dir, file), 'utf8');
  const hasPullRequest = /^  pull_request:\s*$/m.test(text) || /^on:\s*\n(?:.*\n)*?\s+pull_request:/m.test(text);
  if (!hasPullRequest) continue;
  const hasDev = new RegExp(`branches:\\s*\\[[^\\]]*\\b${defaultBranch}\\b[^\\]]*\\]`).test(text) || new RegExp(`-\\s*${defaultBranch}\\b`).test(text);
  if (!hasDev) failures.push(file);
}

if (failures.length) {
  console.error(`Workflow branch gate: PR-gating workflows missing '${defaultBranch}':`);
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}
console.log(`Workflow branch gate: all PR-gating workflows include '${defaultBranch}'.`);
