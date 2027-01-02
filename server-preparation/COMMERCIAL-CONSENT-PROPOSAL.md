# Commercial consent evidence — unintegrated review proposal

**Not a release, legal text, deploy, migration, or authorization to accept customers.**
Based on main commit `04a458178da8dd2824743064f43de3f1d26152b6`.
The implementation is deliberately unreferenced by all routes. The SQL is a
proposal outside the numbered migration directory. No real policy text,
credentials, customer data, provider sessions, or payment operations are included.
The tests use seven exact upstream schema files and fictional in-memory data;
they do not prove hosted D1 behavior or the full production schema.

## Proposed evidence contract

- Pin a reviewed manifest to SHA-256; include individual version IDs and exact
  document hashes for terms, privacy, refund, cancellation and checkout
  disclosures. Catalog is fixed USD $19/$49/month, seats 5/20. Document text
  must come from the server's actual reviewed immutable source, not a browser,
  and the display must represent those exact bytes/versions. The manifest is
  not a legal approval and the sample fixtures are not customer terms.
- Registration: explicit affirmative terms acceptance and privacy acknowledgment,
  same-origin POST; bind a server-generated intent to the existing expiring
  hashed OIDC state/browser proof. After verified Google identity and actual
  successful one-time OIDC consumption, use a single D1 transaction to provision
  the new account, identity, workspace and owner membership with the exact
  receipt and consume the intent. Missing/expired/uncertain proof denies
  provision/session creation; do not infer consent for returning accounts.
- Checkout: owner and unrevoked session, explicit recurring-payment acceptance,
  exact plan/version, server-generated durable attempt identifier. Record
  immutable evidence before **any** provider write. Check again after remote
  preflight reads, before provider customer creation and Checkout Session
  creation. The read-only proof check alone does not authorize a provider
  write or automatically recover an uncertain checkout. All existing eligibility,
  monitoring, KY tax, refund-reserve, rate, billing and launch gates must remain.
- Failed confirmation is a denied operation, even if the database committed
  before the response was lost. Verify the exact durable result read-only,
  do not issue a session, retry a provider operation, or create an inferred
  receipt simply because an operation may have committed.
- Store account/workspace IDs, exact manifest and hashes, server times,
  purpose and applicable plan, not emails, raw state, session cookies, IPs,
  or provider credentials. Pending registration intent may expire in ten
  minutes. Durable receipts are immutable in this proposed schema only.
  **Retention/deletion is not settled:** the restrictive FK/trigger must be
  reconciled with approved privacy, deletion/export, records-retention,
  backup, and lawful retention requirements before introducing real data.

## Required subsequent review/integration (not implemented)

1. Obtain the final, actual reviewed operator/customer terms, privacy notice,
   refund/correction, cancellation, recurring total/tax disclosure and support
   workflows; independently verify actual data/provider/retention facts and
   approved process. Version and hash exact served artifacts.
2. Design and review user-facing explicit unselected acceptance controls and
   a separate version-upgrade/acknowledgment path for existing accounts.
   Preserve controlled-pilot login without falsely inferring acceptance.
3. Integrate the existing OIDC flow carefully; this helper does not verify
   Google's signature/token itself. A missing OIDC state by itself is not
   proof that authorization was successfully consumed. Integrate only after
   the existing trusted successful callback and all identity checks.
   Recheck reviewed manifest/gates on callback before provisioning. Review
   race, identity conflict, lost acknowledgement and session issuance cases.
4. Integrate receipt recording into existing checkout control flow before
   both provider-customer and Checkout POST. Atomically link the generated
   intent to the exact durable reservation/attempt without weakening existing
   anti-duplicate/uncertainty/owner/monitor gates. Review network races,
   exact cents/currency/interval, tax wording, actual hosted subscription
   disclosure parity, retry behavior, and provider-side confirmation.
5. Resolve export/delete/retention before schema approval, then undertake a
   reviewed numbered migration, backup/recovery plan, full local and isolated
   staging tests and external review. No customer-facing routing, migration,
   public registration, actual payment, or release without distinct approvals.

Run the focused suite from the repository root:

```sh
node --test tests/commercial-consent-proposal.test.mjs
```
