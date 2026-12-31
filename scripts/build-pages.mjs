import {copyFile,mkdir,lstat,rm,writeFile,readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
// Explicit public allowlist. Add new browser files here deliberately.
// The shared validation modules below contain pure business validation, not server APIs.
export const publicFiles=Object.freeze([
 "account.html",
 "assistant.png",
 "bc-analytics.webp",
 "bc-assistant.webp",
 "bc-business-creator.webp",
 "bc-calendar.webp",
 "bc-customer-manager.webp",
 "bc-customer-replies.webp",
 "bc-dashboard.webp",
 "bc-earlypay.webp",
 "bc-insights.webp",
 "bc-integrations.webp",
 "bc-job-intelligence.webp",
 "bc-marketing.webp",
 "bc-partnerships.webp",
 "bc-planner.webp",
 "bc-quotes.webp",
 "bc-settings.webp",
 "bc-social-media.webp",
 "bc-training-academy.webp",
 "booking-calendar-export.js",
 "booking-calendar-time.js",
 "booking-contact.js",
 "booking-email-manager.js",
 "booking-manager.js",
 "booking-recurrence.js",
 "campaign-tracker.js",
 "contract-tracking.js",
 "business-growth.js",
 "growth-engine.js",
 "growth-preview.js",
 "growth-adapters.js",
 "growth-snapshot.js",
 "website-builder-core.js",
 "website-builder.js",
 "customer-api.js",
 "customer-dashboard.js",
 "customer-manager.js",
 "customer-onboarding.js",
 "customer-tour.js",
 "document-ai.js",
 "document-customer-fields.js",
 "document-print.js",
 "document-review.js",
 "document-templates.js",
 "document-word.js",
 "expense-manager.js",
 "financial-export.js",
 "financial-report.js",
 "financial-summary.js",
 "financial-trends.js",
 "fraud-sandbox.html",
 "fraud-sandbox.js",
 "index.html",
 "job-calendar.js",
 "job-estimator.js",
 "job-intelligence.js",
 "job-manager.js",
 "ky-commercial-monitor.html",
 "ky-commercial-monitor.js",
 "ky-commercial-monitor-core.js",
 "launch-readiness.html",
 "launch-readiness.js",
 "lead-automation.js",
 "lead-customer-conversion.js",
 "lead-email-manager.js",
 "lead-followups.js",
 "login-preview.html",
 "marketing.png",
 "membership-management-preview.html",
 "membership-management.js",
 "membership-preview.html",
 "payment-sandbox.html",
 "payment-sandbox.js",
 "pilot-feedback.html",
 "pilot-feedback.js",
 "pilot-preview.js",
 "quote-builder.js",
 "reconciliation-sandbox.html",
 "reconciliation-sandbox.js",
 "refund-admin-live.html",
 "refund-admin-live.js",
 "refund-sandbox.html",
 "refund-sandbox.js",
 "settings.webp.png",
 "team-invitations.js",
 "team-manager.js",
 "template-library.js",
 "website-contact-buttons.js",
 "website-lead-manager.js",
 "website-project-gallery.js",
 "website-trust.js",
 "website-visibility.js",
 "workspace-privacy.js",
 "welcome.html",
 "server-preparation/estimate-validation.js",
 "server-preparation/financial-validation.js",
 "server-preparation/customer-validation.js",
 "server-preparation/contract-validation.js"
]);
export const validRevision=v=>typeof v==='string'&&/^[a-f0-9]{40}$/.test(v);
// Public repository SHA only. Never serialize the build environment, URLs,
// branch names, tokens or secrets. Verify the provider's injected commit
// against the actual checked-out source so an override is not mistaken for proof.
export function pagesRevision(root,env=process.env,readHead=()=>execFileSync('git',['rev-parse','--verify','HEAD'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()){
 if(env.CF_PAGES!=='1')return null;
 const revision=env.CF_PAGES_COMMIT_SHA;
 if(!validRevision(revision)||readHead()!==revision)throw Error('Pages revision could not be confirmed');
 return revision;
}
export async function buildPublicSite(root,output,revision=null){
 if(revision!==null&&!validRevision(revision))throw Error('Invalid release revision');
 for(const file of publicFiles){
  const src=resolve(root,file),info=await lstat(src);
  if(!info.isFile()||info.isSymbolicLink())throw Error('Expected regular public asset: '+file);
 }
 // Callers must choose a dedicated generated directory, never a source folder.
 await mkdir(output,{recursive:true});
 for(const file of publicFiles){
  const dest=resolve(output,file);await mkdir(dirname(dest),{recursive:true});
  await copyFile(resolve(root,file),dest);
 }
 // The local index source remains the fictional demo for existing preview tooling.
 // The deployed homepage is the marketing experience, with an explicit demo URL.
 const marketing=await readFile(resolve(root,'welcome.html'),'utf8');
 const demo=await readFile(resolve(root,'index.html'),'utf8');
 await writeFile(resolve(output,'index.html'),marketing.replace(/<title>[^<]+<\/title>/,'<title>BusinessCheck AI</title>'));
 await writeFile(resolve(output,'workspace-preview.html'),demo.replace('Public registration and paid checkout are not open.','Open your account separately to save cloud workspace records.').replace('Sign in to an invited workspace','Open your account'));
 // The generated demo, revision marker and headers are the only additions to the reviewed allowlist.
 await writeFile(resolve(output,'release-info.json'),JSON.stringify({revision})+'\n');
 await writeFile(resolve(output,'_headers'),'/release-info.json\n  Cache-Control: no-store\n  X-Content-Type-Options: nosniff\n');
 return publicFiles.length+2;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const root=fileURLToPath(new URL('../',import.meta.url)),output=resolve(root,'dist');
 // Recreate only the fixed generated output; never upload the repository root.
 await rm(output,{recursive:true,force:true});
 const count=await buildPublicSite(root,output,pagesRevision(root));
 console.log('Prepared '+count+' explicitly approved public assets in dist.');
}
