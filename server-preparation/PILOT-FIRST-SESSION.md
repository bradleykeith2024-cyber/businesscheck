# BusinessCheck AI — first pilot session and handset acceptance

**Internal operator checklist.** No participant has been admitted by this document. The pilot is invitation-only, no-charge, and uses fictional records. Never add a real participant's identity, account IDs, credentials, customer information, screenshots containing private data, or feedback to this repository.

## 1. Before a participant arrives

- Complete the handset test below with an existing controlled account. A cloud browser, resized desktop or simulated phone is not a physical-device result.
- Verify the exact owner-approved staged revision recorded in the current #61 checklist before any action. If the release changes, stop and obtain fresh exact-revision acceptance. Run `node scripts/pilot-preflight.mjs <reviewed-commit-sha>` from a network-authorized environment; do not substitute a passed mock test for a live run.
- Review the latest actual live monitor and the independent staging isolation, internal-account, external-withdrawal and restoration evidence in #61 and #64. Confirm the staging binding and current configuration privately. Keep external pilot admission disabled and its allowlist empty until a specific approved consenting identity is verified.
- Confirm the scoped withdrawal operator, support mailbox and safe restoration plan. Do not open public registration, paid AI, billing, public lead intake, site publishing, automated messages, scheduled review, or maintenance diagnostics. No real provider or payment activity.
- Ask the business owner privately whether they want to try a no-charge, invitation-only preview using fictional data. Record only the verified account and consent in a private authorized workspace. Do not collect passwords, sign-up tokens, actual customer details, financial records or payment information. No external email is sent by this checklist.
- Obtain individual owner approval for that identity before using the reviewed isolated admission procedure. The first participant must finish the walkthrough and blockers must be reviewed before inviting a second. Maximum three approved external businesses.

## 2. Physical handset test — controlled owner, approximately 5 minutes

1. On the actual phone, open https://businesscheck-staging.pages.dev/account in the normal browser (not a desktop-mode session). Sign in with your already authorized Google test account. Confirm the expected fictional workspace appears.
2. Close or skip the optional tour if present; verify that the tool menu can be opened again. Open **Customer Manager**.
3. In portrait orientation at normal zoom, tap the search field, type part of a known fictional customer name, and confirm only matching records remain. Clear the search. Enter a deliberately non-matching term and confirm there is a useful empty result, then clear it. Ensure the keyboard does not permanently hide the search or navigation.
4. Check that search, labels, customer fields, and action controls are reachable without horizontal page scrolling or clipped controls. Rotate the physical phone to landscape and back; verify the menu remains usable. Do not update or delete existing records for this check.
5. Refresh. Verify the same workspace and customer list are visible. Sign out using the application control, refresh again, and confirm that access requires sign-in. Do not leave the controlled account signed in on a shared device.
6. Report device type, browser, portrait/landscape, sign-in, search/clear/no-match, layout and logout as **pass**, **fail** or **not tested**. A short description of any issue is enough; never capture sign-in screens, account addresses, or identifiable records. A failed or untested required step does not pass the handset gate.

## 3. First external no-charge session — suggested 15–25 minutes

Send the draft welcome only after approval and affirmative consent. Have the participant use an individually admitted identity and their own isolated workspace. Explain that some features are intentionally disabled. Keep all records fictional, never choose a real customer or make a real payment, send a message, publish a website or invoke AI.

| Task | Fictional example | Observe |
| --- | --- | --- |
| Open and sign in | Existing approved sign-in link, optional guided tour | Correct workspace; tour can be skipped and restarted; no unintended access |
| Business profile | Example Service Studio (fictional), service business, optional goal | Profile saves and persists after reload; owner sees progress, missing evidence is not shown as complete |
| Customer Manager | Example Customer A, optional fields blank | Save, search, clear and reopen only synthetic customer; layout reachable |
| Quote | One fictional two-hour service at $50/hour, no tax or extra charges | Draft total $100; reopen draft and confirm details; never send the quote |
| Job planning | One fictional service description, one crew and a proposed future date | Review estimate or save an explicitly fictional job if the test owner chooses; no customer notification or external calendar |
| Business health and growth | Review existing sample data and local opportunity suggestions | Recommendations distinguish missing evidence; owner controls any internal task approval |
| Website Builder | Fictional Example Service Studio text; leave contact fields blank if permitted | Save/preview a private draft, no published site or public lead intake |
| Exit | Refresh, check saved fictional records, sign out and refresh | Expected records persist in own workspace only; protected view becomes sign-in requirement |

Use voluntary pilot feedback only if the participant chooses. Ask whether the experience was easy, any blocking step, and which tool was useful; a skipped response is valid. No promise that customer AI, public website hosting, billing or automation is active. No collection of customer names, payment data, or confidential records.

## 4. Outcome and withdrawal

Keep a private minimal record of pass/fail/not tested per step, revision, device/browser, time, operator consent and approval, blockers, and whether the participant wants continued access. No public identity or raw records in GitHub; use redacted status only.

If an unexpected record, sign-in failure, unsafe enabled feature, loss of data or unexpected provider/payment action appears, stop. Do not attempt continued onboarding. Use the reviewed isolated external withdrawal procedure when authorized: close external admission, remove the scoped address, separately revoke the affected session(s), verify denial with the targeted identity, preserve and review data without deletion, and confirm unrelated controlled accounts still work. Restore safe configuration and rerun verification before considering a new invite.

Operational handoff: #61, #64, prior withdrawal evidence and `launch-execution-runbook.md`. This is an unsent rehearsal/checklist, not a completed handset or live participant acceptance.

## Unsent welcome message (after affirmative consent and approval only)

Subject: Your BusinessCheck AI no-charge pilot

Thank you for agreeing to try BusinessCheck AI. Your invitation is for a no-charge preview; you will not be asked to subscribe or provide payment details. Once we confirm access is enabled for your approved account, open https://businesscheck-staging.pages.dev/account and use that account to sign in. The optional tour will show you around.

Please use fictional business and customer information only. Try Customer Manager, a draft quote, the job planner and the private website builder. Some AI, billing, publishing and automation features are intentionally unavailable. Please do not enter real customer details or submit actual payments, messages or public websites.

If something is confusing or fails, contact support@businesscheckai.com with the step and a brief description. Feedback is entirely voluntary; you may stop anytime and ask us to remove pilot access. Please never send passwords, one-time codes, or private customer information.
