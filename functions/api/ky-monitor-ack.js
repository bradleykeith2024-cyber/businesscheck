// Human acknowledgement of actual internal alert receipt; not recovery approval.
import {acknowledgeKyMonitor} from '../../server-preparation/ky-monitor-scheduled.js';
export const onRequestPost=context=>acknowledgeKyMonitor(context);
