# Authentication deployment gate

Proposed architecture: managed OpenID Connect identity provider, Cloudflare Pages Functions backend, D1 workspace database. No custom password storage.

Before enabling registration:
- Select an identity provider and verify current pricing and production limits.
- Configure exact HTTPS callback URLs and issuer; use authorization code flow with PKCE, state and nonce through a maintained OIDC implementation.
- Validate token signature, issuer, audience, expiration and nonce. Identify accounts by issuer and subject, not email alone.
- Store opaque server-side sessions with hashed session identifiers, expiration and revocation. Use Secure, HttpOnly, SameSite cookies. Protect state-changing requests against CSRF.
- Create workspace and owner membership transactionally; never accept role or account identity from browser input.
- Require authentication on AI and workspace endpoints before commercial launch.
- Test invalid tokens, expired sessions, logout, cross-workspace access, role changes, concurrent writes and rate limits.
- Do not import local records automatically. Provide explicit preview and consent.
- Keep existing prototype registration disabled until these checks pass.

External prerequisites: authorized identity-provider configuration, dedicated D1 database and Pages binding, secrets configured outside GitHub. No live credentials or provider are configured by this document.

## Local D1 integration gate

The Database regression tests workflow includes `tests/d1-account-integration.mjs`. It applies the reviewed SQL migrations to an invented local-only D1 database using pinned Wrangler, opens that exact disposable state using Wrangler's local-only platform proxy backed by workerd, and tests the real server functions with fictional identities. It exercises login state consumption, invite admission, duplicate and conflicting registration, sessions, workspace isolation, role changes, CSRF, stale writes, logout, expiry and permanent restrictions. The verified identity exchange is deliberately a local test double; a green result does not prove live OIDC provider connectivity, JWT validation, account recovery, or browser callbacks. Keep staging and production registration closed until a separate managed OIDC test client, exact callback and privately invited test users are configured and the full live flow succeeds. No real customer records, Cloudflare API credentials, provider credentials, or remote writes are used in this CI test.

## Google sign-in staging setup (pending console access)

Use a dedicated Google Auth Platform project/client for **BusinessCheck AI Staging** in Testing status rather than reusing a production client. Do not enable Google Cloud billing, paid APIs, or public publishing for this test. Request only the existing `openid email` scopes; no Gmail, Drive or other Google permissions. See [Google OIDC setup](https://developers.google.com/identity/openid-connect/openid-connect) and [OAuth app testing](https://support.google.com/cloud/answer/13461325).

Create a Web application OAuth client. Register exactly `https://businesscheck-staging.pages.dev/api/auth-callback`; never add wildcard or preview callbacks. This server-side flow does not require a JavaScript origin. Add only individually approved testers in Google if the console requires them; enforce the server-side invite list regardless of provider testing mode. Keep all branding accurate. If the console requires domain verification or other changes, stop and confirm before enabling anything; do not purchase a domain just to run the staging test.

Configure the existing **staging Pages project only** (staging D1 binding already isolated):
- `OIDC_ISSUER`: `https://accounts.google.com` (no trailing slash)
- `OIDC_AUTHORIZATION_ENDPOINT`: `https://accounts.google.com/o/oauth2/v2/auth`
- `OIDC_REDIRECT_URI`: `https://businesscheck-staging.pages.dev/api/auth-callback`
- `OIDC_CLIENT_ID`: the new staging client ID
- `OIDC_CLIENT_SECRET`: privately stored encrypted Cloudflare secret
- `CUSTOMER_PILOT_EMAILS`: privately stored JSON array of specifically approved internal testers only; never commit values

Keep `CUSTOMER_AUTH_ENABLED`, `OIDC_LOGIN_ENABLED` and `CUSTOMER_PILOT_ENABLED` false until setup and tester approval are complete. Only then enable the three together for the isolated staging deployment. Keep production, payments, customer AI, and actual sending disabled. Test allowed sign-in, logout, repeat sign-in, denied uninvited identity and both account/tenant boundaries before opening any customer pilot.

The actual OIDC library regression test uses synthetic RSA-signed tokens and local mock discovery/JWKS responses; it requires signatures, tests claim rejection, and checks configured authorization endpoint consistency. This does not validate real Google credentials, Google console setup or live browser callbacks.

## Separate no-charge external pilot

Keep `CUSTOMER_EXTERNAL_PILOT_ENABLED` absent or false and `CUSTOMER_EXTERNAL_PILOT_EMAILS` absent or an empty array until the owner specifically approves each consenting business after the manual release gates pass. Do not place external participants in the existing internal tester list. In the exact isolated staging project only, the external list permits one verified sign-in email per business, no more than three distinct addresses; duplicates, overlap with the internal list, malformed values and oversized lists fail closed. The separate opt-in also requires the normal invitation/authentication flags, exact staging callback and sandbox origin, isolated database marker, enabled workspace privacy, properly configured feedback administration if enabled, and paused optional AI, sending, leads, booking and payment operations.

The authorized readiness page reports aggregate configuration only; it never identifies the addresses or certifies actual participant consent, business ownership, physical isolation or release approval. This cap governs configured external sign-in addresses, not a lifetime enrollment count. Start with one and do not rotate addresses to bypass the three-business pilot scope. Before changing or removing an external invite, disabling the pilot, or re-enabling any optional service, suspend new external admissions, revoke affected existing sessions using the scoped withdrawal procedure and verify the change. Admission checks govern new sign-ins and do not revoke already issued sessions. Do not configure these flags in production or open public registration.
