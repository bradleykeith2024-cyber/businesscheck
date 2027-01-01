# Independent heartbeat scheduler coverage — preparation only

The current heartbeat is scheduled by GitHub Actions; a successful or failed
run email cannot prove that a run missing from GitHub's scheduler would be
detected. Run the read-only coverage check from an independently scheduled
Cloudflare watcher, at :20 and :50 UTC, to inspect the preceding :57/:27
heartbeat. The first actual check is after the first expected heartbeat since
the immutable baseline. Allow 10 minutes for workflow creation/start, and
require completion by the independent watch slot. Check the exact protected
main revision, scheduled event, attempt 1, actual job and executed read-only
heartbeat step. Do not accept skipped work or a recent unrelated success.

The public GitHub workflow and job-list REST endpoints accept unauthenticated
reads for public resources. This checker only makes fixed-origin GETs, does
not install a token, and makes at most two requests per interval. If the repo
becomes private or GitHub returns an outage/rate-limit, mark evidence unavailable.
The response is redacted and never authorizes payments. An empty run list
for the exact expected window is escalation, not health.

This module is not a scheduler, claim journal, email sender or evidence of
owner receipt. Before wiring it into a watcher, provision and verify a
separate durable, append-only observation/notification claim namespace that
cannot be confused with the customer journal. Preserve all gaps; do not
reschedule/replay an ambiguous notification. Use an independent restricted
owner escalation channel that does not depend on GitHub Actions, with redacted
status and durable delivery/acknowledgment evidence. Fail closed on absent,
late, failed, skipped or unverified coverage. Rehearse actual missing-run
notification and actual owner receipt from the independent scheduler, while
keeping all live checkout controls off. Prove free-tier headroom and exact main
pin before arming; two independent schedulers are not proof against simultaneous
outage. No production flag, clock, credential, baseline or notification is
installed by this proposed code.

References: https://docs.github.com/en/rest/actions/workflow-runs and
https://docs.github.com/en/rest/actions/workflow-jobs .
