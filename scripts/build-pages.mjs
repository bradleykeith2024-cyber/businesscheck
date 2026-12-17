import {copyFile,mkdir,lstat,rm} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
// Explicit public allowlist. Add new browser files here deliberately.
// The three shared validation modules below contain pure business validation, not server APIs.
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
 "customer-api.js",
 "customer-dashboard.js",
 "customer-manager.js",
 "customer-onboarding.js",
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
 "quote-builder.js",
 "reconciliation-sandbox.html",
 "reconciliation-sandbox.js",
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
 "server-preparation/contract-validation.js"
]);
export async function buildPublicSite(root,output){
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
 return publicFiles.length;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const root=fileURLToPath(new URL('../',import.meta.url)),output=resolve(root,'dist');
 // Recreate only the fixed generated output; never upload the repository root.
 await rm(output,{recursive:true,force:true});
 const count=await buildPublicSite(root,output);
 console.log('Prepared '+count+' explicitly approved public assets in dist.');
}
