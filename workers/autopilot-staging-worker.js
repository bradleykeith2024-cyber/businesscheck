// Isolated staging entry point only. Intentionally no deployment/cron config
// or public fetch handler; explicit owner approval required to install a trigger.
import {runStagingReviews} from '../server-preparation/autopilot-review.js';
export default {async scheduled(controller,env,ctx){
 ctx.waitUntil(runStagingReviews(env,controller.scheduledTime).then(result=>console.info('Autopilot staging review counts',result)));
}};
