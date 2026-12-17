// Initial staging-only D1 setup. Never use these commands for production.
import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdtempSync,mkdirSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

export const STAGING_NAME = 'businesscheck-staging';
export const CONFIRMATION = 'INITIALIZE businesscheck-staging';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const check = (condition, message) => { if (!condition) throw new Error(message); };

export async function initializeStaging({mode,confirmation,dbId,files,client,log=console.log}) {
  check(mode === 'plan' || mode === 'apply', 'Invalid staging operation.');
  check(mode !== 'apply' || confirmation === CONFIRMATION, 'Explicit staging initialization confirmation is required.');
  check(typeof dbId === 'string' && uuidPattern.test(dbId), 'Verified staging UUID is required.');
  check(Array.isArray(files) && files.length === 31 && files.every((name,i) =>
    /^\d{3}_.+\.sql$/.test(name) && Number(name.slice(0,3)) === i+1),
    'Expected exactly 31 ordered reviewed migrations; stop for schema review.');
  const databases = await client.list();
  check(Array.isArray(databases), 'Could not verify database identity.');
  const matches = databases.filter(db => db?.name === STAGING_NAME);
  check(matches.length === 1 && matches[0].uuid === dbId, 'Staging database name and UUID do not match.');
  // Do not disclose the names of any existing application objects to CI logs.
  // The only exceptions are known platform-/SQLite-managed internal tables.
  const objects = await client.query("SELECT name, type FROM sqlite_schema WHERE name NOT IN ('_cf_KV','sqlite_sequence') ORDER BY name");
  check(Array.isArray(objects) && objects.length === 0, 'Target is not fresh; stop and privately review migration history.');
  log('Verified staging identity and empty application schema.');
  if (mode === 'plan') {
    log('Read-only preflight passed: 31 migrations ready. No schema changes performed.');
    return;
  }
  // Identity and freshness must be freshly checked in the protected apply job.
  await client.apply();
  const history = await client.query('SELECT name FROM d1_migrations ORDER BY id');
  check(Array.isArray(history) && history.length === files.length &&
    history.every((row,i)=>row.name===files[i]), 'Migration history is unexpected; stop and review.');
  const violations = await client.query('PRAGMA foreign_key_check');
  check(Array.isArray(violations) && violations.length === 0, 'Foreign key integrity check failed.');
  for (const table of ['accounts','workspaces','payment_sandbox_environment','pilot_feedback']) {
    const rows = await client.query('SELECT COUNT(*) AS total FROM '+table);
    check(Array.isArray(rows) && rows.length === 1 && rows[0].total===0, 'Expected empty staging tables.');
  }
  log('PASS: 31 staging migrations, ordered history, foreign keys and empty customer tables.');
}

async function main() {
  const {STAGING_ACTION: mode,STAGING_CONFIRMATION: confirmation,
    STAGING_D1_ID: dbId,CLOUDFLARE_ACCOUNT_ID: accountId,CLOUDFLARE_API_TOKEN: token,
    WRANGLER_BIN: wrangler} = process.env;
  check(typeof accountId==='string' && /^[0-9a-f]{32}$/i.test(accountId), 'Protected account ID is required.');
  check(typeof token==='string' && token.length>0, 'Protected temporary D1 token is required.');
  check(typeof dbId==='string' && uuidPattern.test(dbId), 'Protected verified database UUID is required.');
  check(typeof wrangler==='string' && isAbsolute(wrangler), 'Pinned Wrangler executable is required.');
  const source = fileURLToPath(new URL('../database/',import.meta.url));
  const files = readdirSync(source).filter(name=>/^\d{3}_.+\.sql$/.test(name)).sort();
  const dir = mkdtempSync(join(tmpdir(),'bc-staging-d1-'));
  const config = join(dir,'wrangler.json');
  try {
    mkdirSync(join(dir,'database'));
    for (const file of files) copyFileSync(join(source,file),join(dir,'database',file));
    writeFileSync(config,JSON.stringify({
      name: 'businesscheck-staging-initialization',
      account_id: accountId,
      compatibility_date: '2025-11-01',
      d1_databases:[{binding:'STAGING_DB',database_name: STAGING_NAME,database_id: dbId,migrations_dir:'database'}]
    }),{mode:0o600});
    function cli(args) {
      try {
        return execFileSync(wrangler,['d1',...args,'--config',config],{
          cwd:dir,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:240000,
          env:{...process.env,CLOUDFLARE_SEND_METRICS:'false',CI:'true'}
        });
      } catch {
        throw new Error('Cloudflare D1 command failed. Stop and inspect the staging database privately; do not rerun apply automatically.');
      }
    }
    const client = {
      list:()=>JSON.parse(cli(['list','--json'])),
      query(sql) {
        const result=JSON.parse(cli(['execute','STAGING_DB','--remote','--command',sql,'--json']));
        check(Array.isArray(result)&&result.length===1&&result[0].success===true&&Array.isArray(result[0].results),'D1 verification query failed.');
        return result[0].results;
      },
      apply(){cli(['migrations','apply','STAGING_DB','--remote']);}
    };
    await initializeStaging({mode,confirmation,dbId,files,client});
  } finally {rmSync(dir,{recursive:true,force:true});}
}
if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error=>{console.error(error instanceof SyntaxError?'Unexpected response from Cloudflare; stop and review.':error.message);process.exitCode=1;});
}
