// Local operator-only report. Never place actual snapshots in the repository,
// logs, CI artifacts, or public output. No secrets or provider API calls.
import {readFile} from 'node:fs/promises';
import {reviewRollingRefundReserve} from '../server-preparation/rolling-refund-reserve-review.js';
try {
  if(process.argv.length!==3) throw Error('Expected private snapshot path');
  const supplied=JSON.parse(await readFile(process.argv[2],'utf8'));
  // Use the current clock, not a caller-supplied future clock. The exported
  // calculation permits explicit time only for deterministic tests.
  const result=reviewRollingRefundReserve({...supplied,now:Math.floor(Date.now()/1000)});
  console.log(JSON.stringify(result,null,2));
  if(!result.reviewReady||result.reserveShortfallMinor>0) process.exitCode=1;
} catch {
  console.error('Reserve review unavailable; no payout is authorized.');
  process.exitCode=1;
}
