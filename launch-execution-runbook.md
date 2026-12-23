# BusinessCheck AI — controlled launch execution runbook

**Your business. Understood. Improved. Growing.**

This is an internal execution checklist, not a claim of production readiness or an instruction to enable paid services. Tracking issue: #64; workstreams #57–#63.

## Release order and acceptance

1. **Autopilot (#57):** prove owner-only access, explicit approve/postpone/restore, no duplicate pending tasks, one recorded review per day, revision-conflict recovery, persistence across reload, and no externally executed effects. Background scheduling remains off until a bounded, idempotent server-side worker with a kill switch and private staging evidence exists.
2. **AI Advisor (#58):** verify the draft derives from evidence, goal, approved task counts and focus. Do not include customers' names, contact details, individual records or competitor free text. Mock provider acceptance first. Real provider connectivity and consumption remain separately gated; workspace and global reservation must be enforced server-side. Approved initial planning ceiling: $25 estimated per month after verification, not permission to incur expense.
3. **Website Builder (#59):** test layouts, themes, input escaping, preview sandbox, valid contact links, mobile rendering, save/reload and HTML export. Never publish automatically. Public lead form needs verified tenant-bound routing, consent, rate limits, spam controls and no secrets in HTML. Explicit owner confirmation is required to publish; self-hosted export is available first.
4. **Onboarding (#60):** as owner, save a fictional profile, open customers/quotes/finances, open health dashboard, observe insufficiency honestly, review growth goal, then save a website draft. As member/viewer, confirm restricted tools aren't offered. Verify narrow screens and keyboard navigation. Record real results, not guessed completion.
5. **Pilot acceptance (#61):** use separate controlled owner accounts and an ordinary member test to confirm account isolation, create/reload only fictional records, test revision conflicts, verify logout and anonymous protected APIs; keep registration invitation-only, no paid AI, no live payments, no external notification delivery. Test feedback with authorized access. Never admit a new external business until the readiness gates are confirmed and its invite is approved. Max three no-charge external pilot businesses. Track consent, test dates, feedback, issues and follow-up permission. Do not store personal details in the public repo.
6. **Launch readiness (#62):** run database, AI endpoint, responsive browser and live revision checks; compare test pricing and allowance policy, check Stripe sandbox flags and signed test webhook reconciliation, support routing, DNS and DMARC reporting, export and account isolation. Obtain separate approval before paid provider calls, live checkout or opening public registration. Preserve clear membership terms, dispute/refund review, published cost limits and abuse protections. No additional spending.
7. **Customer acquisition (#63):** use truthful preview landing page and owner-reviewed drafts. Start with direct outreach to suitable small service businesses, pilot feedback and free channels. No unsolicited sending from this runbook, paid advertising, contact harvesting or claims of results.

## Pilot walkthrough (fictional data, controlled test account)
- Sign in; personalize business profile and choose correct workspace.
- Save fictional customers and follow-up dates. Create and record a fictional invoice payment/expense in the legitimate workspace workflow; never actually transact.
- Review Health Dashboard: record evidence percentage; insufficient data must be honest. Use two completed reporting months when checking momentum.
- Save goal; compare a manually verified public competitor observation or fictional sample labeled as such; approve one internal task, postpone another, restore it, save today's review; refresh/reload and check persistence.
- Select an advisor focus, prepare a draft; do not submit it if provider use is not enabled/approved.
- Save website draft and preview all layouts. Download HTML and check call/text/email actions, no real publishing.
- Verify sign-out and role/tenant isolation via authenticated controlled accounts and anonymous endpoint tests.
- Log pass, fail, blocked and evidence separately. Resolve failures before invitations; collect optional feedback after controlled acceptance.

## Release communication drafts (not sent)

**Landing-page headline:** Your business. Understood. Improved. Growing.

**Supporting copy:** A clearer view of your small service business. Track customers, finances, opportunities and a practical growth plan in one workspace. Review recommendations, decide what to improve and build your business website.

**Pilot invitation draft**

Subject: Invitation to try BusinessCheck AI

Hi [business contact],

BusinessCheck AI is being built for small service businesses that want a clearer view of daily operations and practical next steps for growth. We are preparing a limited, no-charge pilot and would welcome your feedback if you are interested.

The pilot includes business-management tools, a health dashboard with explainable recommendations, an owner-controlled roadmap, and a private website builder. Some AI and automation features are still being tested and may be unavailable. There is no paid subscription required for this pilot.

If you would like to be considered, reply to support@businesscheckai.com. We will confirm eligibility and access details before onboarding.

BusinessCheck AI | Your business. Understood. Improved. Growing.

**Follow-up draft (only for approved recipients and where appropriate):** We wanted to check whether you were interested in trying the limited BusinessCheck AI pilot. If not, no action is needed. Reply if you would like details or would prefer not to receive a follow-up.

## Owner approval gates

No public registration, real provider usage or live billing may be switched on by routine implementation. Never send outreach or publish a customer site based only on a recommendation. Stop when reserved spending, new third-party transmission, external business admission or irreversible actions need consent. If a workstream is blocked, continue independent safe preparation and report the blocker. Record actual test results in linked issues.
