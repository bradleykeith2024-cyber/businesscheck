# First-customer acquisition — invitation-only pilot

Status: invitation-only pilot preparation and prospect outreach. Outreach expressions of interest are not account invitations or enrollment; no payment is collected in this pilot. Two controlled test accounts have been used for internal staging checks. The public preview is not an unrestricted commercial deployment.

## Target the first three businesses

BusinessCheck AI is intended for small service businesses. For the initial pilot, focus on owner-operated lawn care, cleaning, handyman, painting and mobile detailing businesses that prepare quotes, manage repeat customers and schedule work manually. Prioritize owners who can give feedback directly. Do not narrow the long-term product to a single trade.

Use existing professional relationships, referrals and publicly listed business contact channels where appropriate. Do not scrape personal addresses, buy lists or automate unsolicited messages. Respect requests not to be contacted.

## Before outreach

- Verify the welcome page and public preview work on mobile and desktop.
- Confirm that preview visitors are told not to enter sensitive information.
- Do not offer account access until Cloudflare, identity, database isolation, backups, privacy and deletion checks pass.
- Use the separate verified-email external pilot allowlist for each consenting participant, never the internal test allowlist. The staging-only external admission gate is disabled by default and rejects configurations over three distinct email addresses. Enable only after individual approval and the manual gates pass; do not rotate entries to bypass the approved scope. Revoke existing sessions when withdrawing access. Do not publish the allowlists.
- Keep paid checkout, AI provider use and automated sending disabled until their respective release gates pass.

## Outreach scripts

### Initial message — before pilot is ready

Subject: Quick question about your business paperwork

Hi [first name],

We're building BusinessCheck AI, a workspace designed for small service businesses to organize customers, quotes and jobs in one place. We're looking for a few business owners who would be willing to tell me which everyday office tasks take up the most time.

Would you be interested in taking a look at the development preview and sharing your feedback? There's no payment or commitment required. Please don't enter real customer information into the preview.

Thanks,
The BusinessCheck AI Team

Use the verified welcome-page link only after confirming it opens: https://businesscheck.pages.dev/welcome.html.

### Follow-up — once, after 3–5 business days

Hi [first name], just following up on BusinessCheck AI. We're particularly interested in whether managing quotes, customer follow-ups or scheduling is a time-consuming part of your work. If you'd like to share feedback, we'd appreciate it. If not, no problem.

Stop if declined or after this unanswered follow-up.

### Pilot invitation — only after the readiness gate passes

Hi [first name],

Thanks for your interest. We'd like to invite you to try the BusinessCheck AI pilot at no charge. We'll start with business profile setup, customer management, quotes and scheduling. Some features, including payments and AI, may still be unavailable. Please use fictional customer records until we confirm the privacy and data-handling checks are complete.

If you'd like to participate, please confirm the email address you want to use for sign-in. We'll confirm eligibility and send sign-in instructions once your access has been enabled privately.

Thanks,
The BusinessCheck AI Team

Never request a password, verification code, payment details or an identity-provider secret.

## 30-minute daily routine

- 5 minutes: review responses and do-not-contact records.
- 10 minutes: identify up to three relevant businesses and verify a suitable business contact channel.
- 10 minutes: send individual messages to appropriate recipients, with one genuine detail about their business.
- 5 minutes: record outcomes and note recurring problems.

This is a suggested low-volume manual routine, not an automated outreach service. Do not assume unsolicited email is exempt from applicable law; review local requirements, including commercial email identification, postal address and opt-out rules, before sending.

## Private lead tracker

Keep this in a private local document or authorized CRM. Never commit real prospect information to the repository.

| Field | Purpose |
| --- | --- |
| Business and trade | Identify the prospect |
| Business contact channel | Record a suitable published or consented channel |
| Main problem | Owner's own description of the workflow |
| Outreach date | Avoid duplicate or excessive contact |
| Status | Research / contacted / interested / declined / pilot invited / active / paid |
| Follow-up date | One appropriate follow-up |
| Permission / do not contact | Respect consent and opt-outs |
| Pilot feedback | Record product issues without unnecessary personal details |

## Pilot success criteria

The owner approved starting with up to three consenting external businesses at no charge (December 21, 2026). Begin with one and expand to no more than three after it passes. Ask each tester to complete a saved business profile, add a fictional customer, prepare a sample quote and create a sample job. Verify sign-out, repeat login and persistence. Ask what is confusing, what saves time and what prevents them from using the product again.

Measure invited businesses, completed onboarding, completed core workflows, repeat visits and willingness to pay. These are pilot measurements, not promised conversion rates. Resolve security and data-loss issues before expanding. Ask about willingness to pay using the approved launch-preparation schedule in pricing.json, without collecting money or implying checkout or AI is already available.

## Conversion gate

Only after real sandbox payment tests, approved pricing and usage limits, applicable policies, production configuration and release approval: invite satisfied pilot customers to choose a paid plan with clear terms. No forced AI credit purchases, automatic overages or pressure to tip. The planned 14-day guarantee must be reflected in approved customer terms. Do not send payment links until the checkout release gate passes.

See PRODUCTION-LAUNCH.md and PAYMENT-STAGING-RUNBOOK.md for technical requirements.


## Internal staging validation — December 18, 2026

- Verified sign-in and isolation using two controlled test accounts; separate business profiles and fictional customer records persisted across refresh and account switching.
- Verified a fictional $90 quote, internal acceptance, invoice draft and scheduled job through completion and refresh. No message, dispatch or payment request was sent.
- Verified privacy export and review-only deletion request cancellation. This does not establish production backup or deletion readiness.
- Added responsive workspace, calendar and membership changes and three local regression checks. Actual phone viewport visual verification remains pending.
- External account invitations, live payments, paid AI and automated outreach remain gated. Use synthetic records for further tests.

## Latest deployment and regression evidence — December 18, 2026

- GitHub commit `31271d5ff0893b08f598ed328d1bd1bc6bc7a0a1`: both AI endpoint tests and database regression workflows succeeded (runs 50354103999 and 50354103655).
- The staging Pages dashboard reported the same commit as its current deployed main revision. The staging feedback page, opened without an authenticated session, requested customer sign-in. The custom-domain account page at https://businesscheckai.com/account stated that customer accounts are not currently available.
- The feedback read authorization regression reproduced a stale-owner read against the previous implementation and passed against the patched implementation, alongside the four other targeted feedback tests. Live authenticated ownership-race testing was not performed.
- No new participant was invited, real data was entered, or money was collected. The above checks are not evidence of full production readiness.

## Mobile acceptance checklist (pending visual verification)

Use the staging hostname only with an existing controlled tester account and fictional data. Record the commit, device/browser, viewport, date, outcome and any reproducible issue without including personal information or session credentials. At minimum check a narrow 360px viewport and a typical 390px viewport, plus landscape rotation and one actual handset before approving the pilot.

| Surface | Required behavior |
| --- | --- |
| Welcome and public preview | Main action is visible, navigation works, preview safety notice is readable, no unintended horizontal page scrolling. |
| Sign-in | Sign-in button and error messages are readable; successful sign-in and logout return to expected pages. |
| Workspace and onboarding | Workspace selection and profile save work; form labels, errors and save actions remain visible with the keyboard open. |
| Customers and quotes | Add a fictional customer and sample quote, reload, then verify persistence; no clipped action buttons or accidental submissions. |
| Jobs and calendar | Open a sample job, change its status, verify persistence, and navigate calendar without overlapping controls. |
| Membership and feedback | Controls remain readable; unavailable features are labeled, voluntary feedback requires consent, and no private records appear before sign-in. |
| Accessibility | Keyboard focus is visible on desktop; zoom/text enlargement does not obscure essential controls, and touch targets are usable. |

Fail the mobile gate for blocked navigation, off-screen essential actions, unsaved changes, exposure of private data or misleading success states. Do not enable public registration, payments, automated messages or paid AI solely because mobile checks pass.

### Automated mobile smoke evidence — December 18, 2026

- Commit `df8c6cf387c592b305e5df69644d2b52f41ae90d`: [mobile workflow run 50357829386](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50357829386) passed after pinning the runner to Ubuntu 24.04 for Playwright 1.56.1 compatibility. AI endpoint workflow 50357829251 also passed.
- Headless Chromium passed 360×800 and 390×844 portrait and 844×390 landscape, including welcome navigation, unauthenticated account/membership/feedback gating, page-width checks and a fictional owner's consent-required feedback submission.
- The test uses a local site build and intercepted fictional API responses; no real account, payment, provider call or customer data was used. It does not complete physical handset, authenticated staging, keyboard, full customer/job/calendar workflow or accessibility acceptance. Keep the pilot gate pending until those checks and remaining launch requirements are satisfied.


### Authenticated desktop onboarding retest — December 18, 2026

- Owner approved Google device verification; the existing controlled staging account returned to its owner workspace. The saved fictional business profile and onboarding completion indicator were visible. Tested on the staging hostname only; the exact deployed SHA was not rechecked during this browser session.
- Used the onboarding shortcut to add a distinctly labeled fictional customer with service and synthetic-only notes, without an email address or phone number. Customer save succeeded and the record was visible after a full refresh. The previously saved test customer remained visible.
- Used the quote shortcut to prepare fictional work at quantity 2 × $45, with $90 subtotal and total. Saved the quote as a draft, did not mark it sent or accepted, and verified the $90 draft in Saved quotes after full refresh. No invoice, payment or external communication was issued.
- Scheduled a distinctly labeled synthetic job for December 20, unassigned, with a fictional location and explicit no-dispatch instructions. Calendar/day filtering showed exactly one job on that date. Marked the synthetic job in progress and then completed; after full refresh the job still appeared with completed status. The synthetic customer, quote and completed job remain in the controlled staging workspace as test evidence.
- No production account, customer data, actual work assignment, paid AI, payment or automatic notification was involved. This is desktop authenticated evidence only; actual handset, keyboard/zoom and remaining privacy, recovery and payment release gates remain outstanding. No external participant has been enrolled.


### Expanded automated mobile owner coverage — December 18, 2026

- Commit `722bd34738b8a4bd1c3bc3e3a3051490005ac73c` expands `tests/mobile-smoke.mjs` with a simulated signed-in owner and strictly local in-memory API fixtures. Unrecognized writes fail rather than contacting any external service; profile, customer, quote and job writes are isolated to the fixture per viewport.
- [Mobile workflow run 50408916905](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50408916905) succeeded. Its logs explicitly record successful public/gated and fictional authenticated owner checks at 360×800, 390×844 and 844×390. The owner tests save the profile, customer, $90 quote draft and unassigned calendar job, verify page width, filter the calendar, reload and verify the fictional records persist. The AI endpoint workflow at the same commit succeeded; database regression was still running at the mobile check.
- The local executor lacked a functioning Chromium binary; the browser execution evidence is from GitHub Actions, not a local browser run. This extends responsive simulated workflow coverage, not a live authenticated staging mobile or physical handset acceptance test. Keyboard, zoom, assistive-technology and physical-device checks remain pending. Do not enable public registration, payments, paid AI or automated outreach on this evidence alone.

## Pilot release evidence — December 20, 2026

The following evidence does **not** authorize external invitations or paid launch. All live verification used the existing controlled test accounts, anonymous probes or isolated Stripe test mode.

| Gate | Current evidence / remaining action |
| --- | --- |
| Deployment and anonymous access | Main commit `f969ec986f976f655d4133021640febe36fa09dc` passed application, mobile and database workflows. [Live monitor run 50646806149](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50646806149): 35/35 probes, including exact anonymous authentication denial and disabled production sandbox endpoints, passed. This is not authenticated production workflow evidence. |
| Existing internal workflows | Earlier controlled staging account isolation and fictional profile/customer/quote/job checks are recorded above. Recheck a complete owner workflow on the current deployed revision and approved pilot environment. |
| Mobile and accessibility | Automated responsive, keyboard and reflow checks have passed; physical handset and live authenticated mobile acceptance remain separate gates. |
| Withdrawal | `tests/pilot-withdrawal.test.mjs` exercises the documented two-step allowlist removal and scoped session revocation with synthetic identities and migrated local SQLite. It uses a fictional verified identity exchange, not an actual Google callback. This does not establish live withdrawal readiness; rehearse with controlled test accounts before enabling an external participant. |
| Privacy and recovery | Review the latest migration, export, deletion-request review and remote full-schema restoration evidence. Confirm production-specific backup scope, incident response and session invalidation. Do not treat a cancellation or pending deletion request as deletion fulfillment. |
| Pilot feedback | Voluntary private feedback and administrator-aggregate access have local tests. Verify the actual invited-account authorization and administrator separation in the intended environment before enabling feedback. |
| Payments | In staging, a delayed deletion for a previously fully refunded test subscription and an unpaid expired checkout were safely acknowledged after read-only local record verification. Stripe returned HTTP 200 on both retries, and the expired checkout remained expired with no activation. Historic attempts can remain red despite recovery. No real charge, new refund or entitlement was issued. Live checkout, approved pricing and commercial terms remain separate gates. |

### Before granting the first external account invitation

1. Choose one consenting owner-operated service business and agree on fictional data only. Expressions of interest may be collected via separately authorized outreach; do not send account access instructions or add an email before individual owner approval.
2. Review the unresolved gates above and the production launch runbook. Verify the exact intended deployment, allowlist, database and optional-service safety controls. Keep public registration, real payments, paid AI, automated sending and unreviewed integrations off.
3. Confirm access with the participant's verified email through the authorized private configuration; do not request a password or verification code. Record only non-sensitive acceptance evidence.
4. Ask the participant to save a fictional profile, customer, quote and job, sign out, sign back in and verify persistence. Ask for voluntary private feedback. Keep the participant count to one initially, then expand to a maximum of three external participants only after the first completes the acceptance checklist.
5. Stop invitations if isolation, privacy, persistence, authentication or recovery fails. Withdraw access by the reviewed two-step procedure in PRODUCTION-LAUNCH.md and preserve data for the separate privacy process. A successful pilot does not authorize live billing or public registration.

The combined release plan in COMBINED-LAUNCH-PLAN.md records the approved prices, allowances, conditional $25 estimated platform ceiling, and the no-charge pilot scope. This approval does not identify or enroll a participant, authorize outbound outreach, or permit actual charges.


### Authenticated two-account desktop acceptance — December 21, 2026

- Existing controlled account A signed in after owner-approved Google device verification. The previously saved fictional profile loaded. Created one synthetic customer with no contact details, a $90 draft quote (2 × $45, no tax), and a synthetic unassigned job dated December 22. Marked only that job completed. After full refresh, the new customer, saved quote and completed job all persisted. Workspace privacy controls loaded, and the deletion request button remained disabled without confirmation. No deletion request was submitted.
- Signed out A; the staging login screen returned. Signed into the second existing controlled account B. B showed its distinct fictional profile and one existing fictional customer, with no saved quotes or scheduled jobs in December. A’s newly created records were not displayed in B’s workspace. Signed out B and verified the login screen returned. This is a browser-level isolation observation, not a comprehensive authorization penetration test.
- The GitHub main revision at the time of review was `92182ac676b3924d9ef15faaeaae7c628458053a` with [AI tests](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50904487311), [database regression](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50904487288), [mobile smoke](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50904487309) and [canonical revision](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50904487412) passing. The browser session was on the staging hostname; no separate revision read was made within the authenticated tab.
- No real customer contact, dispatch, provider call, payment, account invitation or configuration change was performed. The synthetic records were retained for evidence. Actual handset acceptance, authenticated membership/feedback administrator checks, live withdrawal rehearsal and remaining launch gates are still outstanding.

### Latest staging checkpoint — December 21, 2026

- On the canonical staging hostname, the second existing controlled account signed in again; the distinct fictional customer persisted. Cloudflare's staging deployment displayed main commit `c4b4740e2335704d2dda0832cd31b5b038f15414`. The four corresponding push workflows (AI, database, mobile and canonical revision) returned success.
- The full-schema fictional remote recovery drill [50632331683](https://github.com/bradleykeith2024-cyber/businesscheck/actions/runs/50632331683) succeeded including session invalidation; see DATABASE-RECOVERY.md. This does not exercise restoration of a production backup or actual post-incident reconciliation.
- Live withdrawal was paused before writes: the staging internal allowlist is a secret, and its complete original value could not be verified for restoration. Neither the allowlist nor any sessions were revoked. A separate exact private restoration procedure remains required; synthetic withdrawal regression is not a substitute. No external participant was admitted and no optional paid or sending service was activated.
- In a further signed-in staging review, the privacy controls kept the deletion request button disabled for an incorrect confirmation; no request or export was submitted. The membership screen displayed the existing sandbox Professional membership with one occupied seat and zero pending invites, customer AI disabled, zero usage, unavailable allowances, and disabled subscription, invoice and tip buttons. Pilot feedback correctly reported that it was not enabled. The first sign-out click during initial workspace loading did not complete; a click after loading finished returned to the signed-out screen. Investigate the early-click race separately; this is not proof of robust logout during loading.
