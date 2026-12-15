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
