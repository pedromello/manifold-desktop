# Distribution API contract

The integration source of truth is the Manifold website repository's [distribution API v1 TypeScript contract](https://github.com/pedromello/manifoldpowered.com/blob/main/contracts/desktop/v1.ts), [OpenAPI document](https://github.com/pedromello/manifoldpowered.com/blob/main/docs/openapi/manifold-desktop-v1.yaml), and [compatibility policy](https://github.com/pedromello/manifoldpowered.com/blob/main/docs/manifold-desktop-api-compatibility.md). This snapshot is synchronized with upstream commit `08c8452f238f85dfadb2ce4fe3b75c6d7b4bad74`.

`src/contracts/desktop-v1.ts` is a vendored snapshot of the application-independent Zod contract. It deliberately retains the API and manifest version literals, uppercase platform and architecture vocabulary, string byte sizes, SHA-256 rules, and path-confinement checks. When updating it:

1. Review the upstream compatibility policy and OpenAPI diff.
2. Replace the snapshot from `contracts/desktop/v1.ts` rather than importing website-internal models.
3. Update the pinned upstream commit above and run the contract tests.
4. Treat new API or manifest versions as explicit implementations; never silently accept them as v1.

The native API root is `/api/v1`. Production uses `https://www.manifoldpowered.com`; development uses the website's conventional local origin, `http://localhost:3000`. Because upstream does not publish a canonical staging hostname, staging requires an explicit HTTPS `MANIFOLD_API_BASE_URL` origin. API calls, cookie-jar handling, downloads, installation, filesystem mutation, and game launching belong in narrow Rust commands. The WebView must not receive a generic HTTP client or the `session_id` cookie.

The backend is API-first and does not expose client-specific endpoint trees.
Email login uses `/otp` and `/otp/sessions`. Google login uses the browser
and `/sessions/google/desktop`. Both use `/sessions` for logout. Catalog and
ownership reuse `/games` and `/library`. Release distribution uses general
`/games/:slug/releases`, `/releases`, and `/artifacts` resources.

Catalog game responses are mode-aware. The desktop accepts a nullable local
`price` and consumes `status`, `ownership_status`, `purchase_mode`, and
`external_offer`. `STEAM_ONLY` and `ONLY_DISPLAY` entries are informational:
they may show the captured Steam offer and an HTTPS Steam link, but they must
never be presented as free, locally purchasable, downloadable, installable, or
manageable. A missing external amount means the Steam price is unavailable.

## Authentication

Email OTP remains available on Login and Library. For Google, Rust opens
`/desktop/google` in the default browser with a random state, an S256 challenge
and an ephemeral loopback port. The verifier stays in Rust. Only the website
interacts with the identity provider and handles explicit OTP linking.

The listener accepts the matching return at `http://127.0.0.1:{port}/callback`
for up to five minutes. The website issues a single-use code valid for
60 seconds. Rust exchanges the code, state and verifier at
`POST /api/v1/sessions/google/desktop` without following redirects. It checks
the 201 session response against the `session_id` cookie and the account ID
from `GET /api/v1/user` before adopting the client.

Rust owns the cookie jar and persists the session token in the OS credential
store. The WebView receives only the account fields. On logout, Rust detaches
the authenticated client and attempts both local credential removal and
server revocation. Keep login URLs, cookies and tokens out of logs.

See the [website handoff contract](https://github.com/pedromello/manifoldpowered.com/blob/5763a7030e46c29aba8b0a6d0e2abcfa316cf692/docs/desktop-google-login.md)
and the [release checks](release-process.md#google-sign-in).
