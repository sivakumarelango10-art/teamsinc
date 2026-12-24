/**
 * Keeps the migrations consistent: numbers without gaps or doubles, and nothing published changes any more.
 * node scripts/checkMigrations.js [commit]   the commit before the push; without it only the names are checked
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const FOLDER = 'supabase/migrations';
const problems = [];

const files = fs.readdirSync(FOLDER).sort();
files.forEach((file, index) => {
  if (!/^\d{3}_[a-z0-9_]+\.sql$/.test(file)) problems.push(`${file}: the name has to look like 046_what_it_does.sql`);
  else if (Number(file.slice(0, 3)) !== index + 1) problems.push(`${file}: expected number ${String(index + 1).padStart(3, '0')}. Numbers have no gaps and no doubles.`);
});

const before = process.argv[2];
if (before && !/^0+$/.test(before)) {
  if (!/^[0-9a-f]{7,40}$/.test(before)) throw new Error('The commit has to be a hash.');
  // Added files are fine. Changed, deleted and renamed ones may already run in production.
  const changed = execFileSync('git', ['diff', '--name-status', '--diff-filter=a', before, 'HEAD', '--', FOLDER], { encoding: 'utf8' }).trim();
  if (changed) problems.push(`Published migrations changed. Add a new one instead:\n${changed}`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${files.length} migrations are consistent.`);
