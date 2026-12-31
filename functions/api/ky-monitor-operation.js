// Scan/watch/heartbeat service endpoint; independent digest-based credentials. No public
// status or provider data; closed until separately configured and verified.
import {scheduledKyMonitor} from '../../server-preparation/ky-monitor-scheduled.js';
export const onRequestPost=context=>scheduledKyMonitor(context);
