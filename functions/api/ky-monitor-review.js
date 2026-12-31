// Explicit operator review of historical monitoring exceptions. No receipt
// claim, payment, entitlement or recovery authorization.
import {reviewKyMonitorException} from '../../server-preparation/ky-monitor-scheduled.js';
export const onRequestPost=context=>reviewKyMonitorException(context);
