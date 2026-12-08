# Cookie-only browser sessions

The learner and admin web apps use the `HttpOnly` access and refresh cookies.
Password login, Google login, completion of two-factor login, refresh, and
password change do not return access or refresh credentials to browser code.
They still supply CSRF/session metadata. The short-lived pre-login two-factor
challenge remains a separate proof, not an authenticated session credential.

For the hosted Vercel apps, browser API requests must use same-origin `/api`
rewrites. The admin app's hosted Socket.IO client also uses its first-party
cookie through `/socket.io` (polling). On custom deployments, configure
first-party or same-site cookie routing for both REST and Socket.IO. The
Render cookie must not specify an incompatible `COOKIE_DOMAIN` when served
through Vercel; leave it host-only for the provided rewrites.

JSON bearer transport is disabled by default. A trusted server-to-server
or managed CLI integration may use it only after the backend operator provisions
a strong secret in `TRSTPREP_NATIVE_AUTH_CLIENT_KEY` (at least 32 bytes).
The integration must supply both `X-Auth-Mode: bearer` and the corresponding
`X-Auth-Client-Key` header, without session cookies or browser origin/fetch
metadata. Once authenticated, it may refresh by providing a JSON
`refreshToken` field. The integration key authorizes the response format only;
it never replaces user authentication, JWT validation, or session checks.
Never put the key in a browser bundle or distributed app. Unprovisioned clients
can use a cookie jar; browser clients are always cookie-only.

Roll out the browser bundles and first-party rewrites before enforcing
cookie-only responses on the backend. In staging, test admin and learner
login, 2FA, refresh, password change, and reconnect with third-party cookies
disabled. Verify that no session tokens appear in browser JSON or Web
Storage. Coordinate revocation of previously issued refresh credentials as
a separate production operation after cutover; it will require users to
sign in again. Nothing in this change revokes existing production sessions.
