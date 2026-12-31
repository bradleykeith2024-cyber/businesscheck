// For the reviewed, separately protected independent scheduled workflow only.
// Exact reviewed main SHA and separate heartbeat token; no offline build, retry,
// external communication, or broad GitHub token permission.
import {invokeKyMonitor} from '../server-preparation/ky-monitor-scheduled-client.js';
const e=process.env;
if(e.GITHUB_REPOSITORY!=='bradleykeith2024-cyber/businesscheck'||e.GITHUB_REF!=='refs/heads/main'||
 e.GITHUB_RUN_ATTEMPT!=='1'||e.GITHUB_EVENT_NAME!=='schedule'||e.KY_MONITOR_HEARTBEAT_AUTHORIZED!=='true'||
 !/^[a-f0-9]{40}$/.test(e.GITHUB_SHA??'')||e.KY_MONITOR_REVIEWED_MAIN_SHA!==e.GITHUB_SHA){
 console.error('Independent heartbeat not authorized or reviewed main changed.');process.exitCode=1;
}else{
 try{await invokeKyMonitor({action:'heartbeat',token:e.KY_MONITOR_HEARTBEAT_TOKEN});console.log('Independent heartbeat response verified; not launch approval.');}
 catch{console.error('Independent heartbeat requires operator escalation. Do not retry.');process.exitCode=1;}
}
