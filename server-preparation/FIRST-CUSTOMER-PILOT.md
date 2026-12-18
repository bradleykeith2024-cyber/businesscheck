# First-customer acquisition — invitation-only pilot

Status: invitation-only pilot preparation. No external participants have been invited or enrolled and no payment has been collected. Two controlled test accounts have been used for internal staging checks. The public preview is not an unrestricted commercial deployment.

## Target the first three businesses

BusinessCheck AI is intended for small service businesses. For the initial pilot, focus on owner-operated lawn care, cleaning, handyman, painting and mobile detailing businesses that prepare quotes, manage repeat customers and schedule work manually. Prioritize owners who can give feedback directly. Do not narrow the long-term product to a single trade.

Use existing professional relationships, referrals and publicly listed business contact channels where appropriate. Do not scrape personal addresses, buy lists or automate unsolicited messages. Respect requests not to be contacted.

## Before outreach

- Verify the welcome page and public preview work on mobile and desktop.
- Confirm that preview visitors are told not to enter sensitive information.
- Do not offer account access until Cloudflare, identity, database isolation, backups, privacy and deletion checks pass.
- Use the verified-email pilot allowlist for each consenting participant. Do not publish the allowlist.
- Keep paid checkout, AI provider use and automated sending disabled until their respective release gates pass.

## Outreach scripts

### Initial message — before pilot is ready

Subject: Quick question about your business paperwork

Hi [first name],

I'm building BusinessCheck AI, a workspace designed for small service businesses to organize customers, quotes and jobs in one place. I'm looking for a few business owners who would be willing to tell me which everyday office tasks take up the most time.

Would you be interested in taking a look at the development preview and sharing your feedback? There's no payment or commitment required. Please don't enter real customer information into the preview.

Thanks,
Bradley
BusinessCheck AI

Use the verified welcome-page link only after confirming it opens: https://businesscheck.pages.dev/welcome.html.

### Follow-up — once, after 3–5 business days

Hi [first name], just following up on BusinessCheck AI. I'm particularly interested in whether managing quotes, customer follow-ups or scheduling is a time-consuming part of your work. If you'd like to share feedback, I'd appreciate it. If not, no problem.

Stop if declined or after this unanswered follow-up.

### Pilot invitation — only after the readiness gate passes

Hi [first name],

Thanks for your interest. I'd like to invite you to try the BusinessCheck AI pilot at no charge. We'll start with business profile setup, customer management, quotes and scheduling. Some features, including payments and AI, may still be unavailable. Please use fictional customer records until I confirm the privacy and data-handling checks are complete.

If you'd like to participate, please confirm the email address you want to use for sign-in. I'll enable access for that address privately and send instructions once it is ready.

Thanks,
Bradley
BusinessCheck AI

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

Start with 1–3 consenting businesses. Ask each tester to complete a saved business profile, add a fictional customer, prepare a sample quote and create a sample job. Verify sign-out, repeat login and persistence. Ask what is confusing, what saves time and what prevents them from using the product again.

Measure invited businesses, completed onboarding, completed core workflows, repeat visits and willingness to pay. These are pilot measurements, not promised conversion rates. Resolve security and data-loss issues before expanding. Ask about willingness to pay without collecting money or presenting provisional pricing as final.

## Conversion gate

Only after real sandbox payment tests, approved pricing and usage limits, applicable policies, production configuration and release approval: invite satisfied pilot customers to choose a paid plan with clear terms. No forced AI credit purchases, automatic overages or pressure to tip. The planned 14-day guarantee must be reflected in approved customer terms. Do not send payment links until the checkout release gate passes.

See PRODUCTION-LAUNCH.md and PAYMENT-STAGING-RUNBOOK.md for technical requirements.


## Internal staging validation — December 18, 2026

- Verified sign-in and isolation using two controlled test accounts; separate business profiles and fictional customer records persisted across refresh and account switching.
- Verified a fictional $90 quote, internal acceptance, invoice draft and scheduled job through completion and refresh. No message, dispatch or payment request was sent.
- Verified privacy export and review-only deletion request cancellation. This does not establish production backup or deletion readiness.
- Added responsive workspace, calendar and membership changes and three local regression checks. Actual phone viewport visual verification remains pending.
- External account invitations, live payments, paid AI and automated outreach remain gated. Use synthetic records for further tests.
