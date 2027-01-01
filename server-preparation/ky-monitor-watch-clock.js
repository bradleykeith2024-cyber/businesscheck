import {createKyMonitorClock} from './ky-monitor-clock-worker.js';
import {runKyHeartbeatOutageWatch} from './ky-heartbeat-outage-watch.js';
// Independent missing-heartbeat evidence is mandatory on the deployed watch entrypoint.
export default createKyMonitorClock('watch',{beforeWatch:runKyHeartbeatOutageWatch});
