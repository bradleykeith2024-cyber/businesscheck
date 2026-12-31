// One controlled internal test only, no production data or payment calls.
import {deliverKyMonitorAlert} from '../server-preparation/ky-commercial-alert-delivery.js';
const env=process.env;
if(env.GITHUB_REPOSITORY!=='bradleykeith2024-cyber/businesscheck'||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_RUN_ATTEMPT!=='1'||
 env.GITHUB_EVENT_NAME!=='workflow_dispatch'||env.EXPECTED_COMMIT!==env.GITHUB_SHA||!(/^[a-f0-9]{40}$/.test(env.GITHUB_SHA??''))||
 env.CONFIRMATION!=='SEND ONE FICTIONAL INTERNAL ALERT'||env.KY_ALERT_PROTECTED_APPROVAL!=='true'){
 console.error('Protected fictional rehearsal not authorized.');process.exit(1);
}
let claimed=false,recorded=false;
const r=await deliverKyMonitorAlert({env,fictional:true,
 readPage:({kind})=>({monitorComplete:true,hasMore:false,nextCursor:null,checked:kind==='hold'?1:0,
  [kind==='hold'?'issues':'items']:kind==='hold'?[{attemptId:'fictional_hold_for_rehearsal',reason:'renewal_hold_missing'}]:[],paymentAllowed:false}),
 claim:async()=>{if(claimed)return false;claimed=true;return true;},
 record:async()=>{if(recorded)return false;recorded=true;return true;}
});
console.log('Fictional alert transport result: '+r.state+'. Human acknowledgement: not yet verified.');
if(r.state!=='provider_reported_delivered'||!claimed||!recorded||r.acknowledged||r.paymentAllowed){
 console.error('Independent review required; do not retry the send.'); process.exitCode=1;
}
