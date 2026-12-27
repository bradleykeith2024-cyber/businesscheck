// Manual, credential-free preflight for the canonical isolated pilot only.
// Does not log response bodies, IDs, cookies, redirects or arbitrary error text.
import { pathToFileURL } from 'node:url';
const origin = 'https://businesscheck-staging.pages.dev';
const workspace = 'pilot-preflight-no-workspace';
const unavailable = (error) => ({ error });
const apiChecks = Object.freeze([
  ['/api/session', 401, { authenticated: false }],
  ['/api/workspaces', 401, unavailable('Unauthorized.')],
  [`/api/documents?workspace=${workspace}&key=customers`, 401, unavailable('Unauthorized.'), ' (customers)'],
  ['/api/team-invitations', 401, unavailable('Unauthorized.'), ' (incoming)'],
  [`/api/team-invitations?workspace=${workspace}`, 401, unavailable('Unauthorized.'), ' (owner list)'],
  [`/api/workspace-privacy?workspace=${workspace}`, 401, unavailable('Unauthorized.')],
  [`/api/pilot-feedback?workspace=${workspace}`, 401, unavailable('Unauthorized.'), ' (workspace)'],
  ['/api/pilot-feedback?summary=true', 401, unavailable('Unauthorized.'), ' (summary)'],
  ['/api/payment-sandbox', 503, unavailable('Sandbox billing unavailable.')],
  ['/api/refund-sandbox', 503, unavailable('Sandbox refunds unavailable.')],
  ['/api/refund-sandbox?admin=true&reserve=true', 503, unavailable('Sandbox refunds unavailable.'), ' (reserve)'],
  ['/api/fraud-sandbox', 503, unavailable('Sandbox administration unavailable.')],
  ['/api/reconciliation-sandbox', 503, unavailable('Reconciliation unavailable.')],
  ['/api/staging-readiness', 503, unavailable('Diagnostics unavailable.')],
]);
const shaPattern = /^[a-f0-9]{40}$/;
const bound = 8192;
const safeReasons = new Set(['unexpected HTTP status', 'unexpected content type', 'response too large', 'invalid JSON', 'unexpected response shape', 'missing no-store', 'network or timeout failure']);
const fail = (reason) => { throw new Error(reason); };
async function readJSON(response) {
  if (!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) fail('unexpected content type');
  if (!response.body) fail('invalid JSON');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0, text = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > bound) {
        try { await reader.cancel(); } catch { /* no response data is logged */ }
        fail('response too large');
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } catch (error) {
    if (error.message === 'response too large') throw error;
    fail('invalid JSON');
  } finally { reader.releaseLock(); }
}
const exact = (actual, expected) => actual !== null && typeof actual === 'object' && !Array.isArray(actual) && Object.keys(actual).length === Object.keys(expected).length && Object.entries(expected).every(([k,v]) => Object.hasOwn(actual,k) && actual[k] === v);
// Cancel before consuming an unexpected response. This keeps potential record
// bodies out of memory and releases the connection; never expose their content.
function discard(response) {
  if (response.body && !response.body.locked) void response.body.cancel().catch(()=>{});
}
async function inspect(fetcher, path, status, body, requireNoStore) {
  const response = await fetcher(origin + path, { method:'GET', redirect:'manual', cache:'no-store', credentials:'omit', signal:AbortSignal.timeout(12000) });
  try {
    if (response.status !== status) fail('unexpected HTTP status');
    if (requireNoStore && !/(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.headers.get('cache-control') || '')) fail('missing no-store');
    if (!exact(await readJSON(response), body)) fail('unexpected response shape');
  } finally { discard(response); }
}
export async function pilotPreflight(expectedRevision, fetcher = fetch) {
  if (typeof expectedRevision !== 'string' || !shaPattern.test(expectedRevision)) throw new Error('Provide the exact reviewed 40-character lowercase commit SHA.');
  const results = [];
  const run = async (label, path, status, body, requireNoStore) => {
    try {
      await inspect(fetcher,path,status,body,requireNoStore);
      results.push({label, passed:true});
    } catch (error) {
      // Only allow known static error strings; never include raw responses/errors.
      results.push({ label, passed:false, reason:safeReasons.has(error?.message) ? error.message : 'network or timeout failure' });
    }
    return results.at(-1).passed;
  };
  if (!await run('reviewed revision before probes','/release-info.json',200,{revision:expectedRevision},false)) return { passed:false, results };
  // Sequential, bounded GETs: no account, provider, webhook or write paths.
  for (const [path,status,body,qualifier=''] of apiChecks) await run(path.split('?')[0] + qualifier,path,status,body,true);
  await run('reviewed revision after probes','/release-info.json',200,{revision:expectedRevision},false);
  return { passed:results.every(r=>r.passed), results };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if(process.argv.length !== 3) throw new Error('Provide the exact reviewed 40-character lowercase commit SHA.');
    const result = await pilotPreflight(process.argv[2]);
    for (const r of result.results) console.log(`${r.passed?'PASS':'FAIL'} ${r.label}${r.passed?'':': '+r.reason}`);
    console.log(`Preflight: ${result.results.filter(r=>r.passed).length}/${result.results.length} checks passed.`);
    console.log('Read-only anonymous evidence only; not approval or proof of external admission, authorization, physical isolation, support, or handset acceptance.');
    if(!result.passed) process.exitCode=1;
  } catch {console.error('Usage: node scripts/pilot-preflight.mjs <reviewed 40-character lowercase commit SHA>');process.exitCode=1;}
}
