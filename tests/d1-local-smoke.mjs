// Disposable Cloudflare D1 emulator compatibility check. No Cloudflare credentials,
// account ID, live database ID, external services, or remote execution are needed.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const source = fileURLToPath(new URL('../database/', import.meta.url));
const filenames = readdirSync(source).filter(name => /^\d{3}_.*\.sql$/.test(name)).sort();
assert.ok(filenames.length >= 31, 'Expected all reviewed schema migrations');
for (const [i, filename] of filenames.entries()) {
  assert.equal(Number(filename.slice(0, 3)), i + 1, 'Migration numbers must be contiguous');
}
const dir = mkdtempSync(join(tmpdir(), 'businesscheck-d1-local-'));
const config = join(dir, 'wrangler.json');
const persistence = join(dir, 'state');
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLOUDFLARE_|CF_)/i.test(name)));
env.CLOUDFLARE_SEND_METRICS = 'false';
env.CI = 'true';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function localD1(args) {
  // Every operation addresses an invented binding and MUST use --local.
  try {
    return execFileSync(npm, ['exec', '--yes', '--package=wrangler@4.173.1', '--',
      'wrangler', 'd1', ...args, '--local', '--config', config, '--persist-to', persistence],
      {cwd: dir, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 180000});
  } catch (error) {
    if (error.stdout) console.error(error.stdout);
    throw error;
  }
}
function query(sql) {
  const result = JSON.parse(localD1(['execute', 'LOCAL_TEST_DB', '--command', sql, '--json']));
  assert.ok(Array.isArray(result) && result.length === 1 && result[0].success === true,
    'Expected a successful local D1 query');
  assert.ok(Array.isArray(result[0].results));
  return result[0].results;
}
function assertHistory() {
  assert.deepEqual(query('SELECT name FROM d1_migrations ORDER BY id').map(row => row.name),
    filenames, 'D1 migration bookkeeping must record every migration exactly once and in order');
}

try {
  mkdirSync(join(dir, 'database'));
  for (const file of filenames) copyFileSync(join(source, file), join(dir, 'database', file));
  writeFileSync(config, JSON.stringify({
    name: 'businesscheck-local-schema-test',
    compatibility_date: '2025-11-01',
    d1_databases: [{
      binding: 'LOCAL_TEST_DB',
      database_name: 'disposable-local-test',
      database_id: '00000000-0000-4000-8000-000000000001',
      migrations_dir: 'database'
    }]
  }));
  console.log(localD1(['migrations', 'apply', 'LOCAL_TEST_DB']));
  assertHistory();
  assert.deepEqual(query('PRAGMA foreign_key_check'), [], 'No foreign key violations');
  const tables = ['accounts', 'workspaces', 'payment_sandbox_environment', 'pilot_feedback'];
  for (const table of tables) {
    assert.equal(query('SELECT COUNT(*) AS total FROM ' + table)[0].total, 0, table + ' must start empty');
  }
  // A second invocation must be a no-op rather than replaying schema changes.
  console.log(localD1(['migrations', 'apply', 'LOCAL_TEST_DB']));
  assertHistory();
  console.log('PASS: ' + filenames.length + ' migrations, ordered history, empty staging tables, foreign keys, and repeat apply.');
} finally {
  rmSync(dir, {recursive: true, force: true});
}
