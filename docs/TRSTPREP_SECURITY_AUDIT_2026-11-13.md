# Trstprep — Consolidated Security Re-Audit

**Report date:** 13 November 2026  
**Targets:** `trstprep.vercel.app`, `trstprep-admin.vercel.app`, `trstprep-v-1.onrender.com`, `trstprep.com`, and `github.com/premchadda/2.1`  
**Audit type:** Read-only defensive security review of the live frontend, admin panel, backend API, deployment configuration, and public source repository  
**Prepared for:** The owner/operator of Trstprep  
**Classification:** Confidential — internal remediation use

---

## 0. How to read this report

This report consolidates two workstreams:

1. **Live-surface testing** of the three deployed hosts and the apex domain, using non-destructive HTTP probes, header inspection, bundle review, DNS checks, and unauthenticated endpoint sweeps.
2. **Deep source review** of the public repository at commit `def658262fca6708f369be38c376105e4526d9f7` (219 commits of history fetched with blob filtering), including backend routes/middleware, frontend and admin authentication, database migrations, Docker/Compose, Nginx, CI, and backup scripts.

Severity is a professional judgement based on exploitability, privilege required, blast radius, and whether the issue is reachable in the deployed configuration. Findings are marked with their verification basis:

- **Live** — observed directly against a deployed host.
- **Source** — confirmed in the repository at HEAD.
- **Both** — confirmed in both places.
- **Conditional** — depends on a deployment setting, credential, or runtime state that could not be read in this audit.

No exploit payloads were fired, no accounts were created, no writes were made to the repository, and no authenticated functionality was exercised.

---

## 1. Executive summary

### 1.1 Overall posture

**Risk rating: Elevated.**

The application has clearly improved since the prior audit. The previously reported CSRF-cookie bypass, the RLS `IS NULL` fail-open policy clauses, several Nginx header-shadowing issues, and most of the supply-chain findings are fixed in the current source. Live probing also shows meaningful controls: HSTS preload, source maps blocked, CORS origin allowlisting, `Cache-Control: no-store` on auth responses, admin `X-Frame-Options: DENY` and `noindex`, and no secrets or source maps in the deployed student bundle.

However, two issues stand out:

1. **Authentication tokens are still returned in JSON and persisted in Web Storage**, even though the backend also sets httpOnly cookies and the live frontend proxies `/api/*` same-origin. This keeps the largest XSS/credential-theft blast radius alive and, for the admin panel, writes refresh tokens to `localStorage` despite a comment saying “sessionStorage ONLY”.
2. **A limited admin can edit their own role and grant themselves any permission row in the database.** A user with the default `users:edit` permission can reach the role-management API because `roles` is mapped to the `users` resource, and `PUT /api/admin/roles/:id` has no self-role guard. This is a direct horizontal-to-vertical privilege escalation.

No unauthenticated remote code execution, SQL injection, command injection, path traversal, or live secret leak was confirmed. The public git history currently contains no `.env` file and no `M3 Key.txt` in any of the 219 commits, although documentation in the repository still claims a historical leak. Because past exposure and credential rotation cannot be proven from the outside, treat any credential that was ever committed or deployed as requiring rotation.

### 1.2 Headline findings

| #               | Severity | Finding                                                                                                                                                                                                                       | Basis                                                   |
| --------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| **AUTH-01**     | **High** | Access and refresh tokens are returned in JSON and stored in `localStorage`/`sessionStorage` by the student app; the admin app writes both to `localStorage` despite a “sessionStorage ONLY” comment.                         | Both                                                    |
| **AUTH-02**     | **High** | An admin holding only `users:edit` can edit their own role through `PUT /api/admin/roles/:id` and grant themselves arbitrary permission rows, including `settings:edit`, `roles:edit`, `tests:edit`, and `audit_logs:delete`. | Source (backend), conditional on deployed admin version |
| **AUTH-03**     | Medium   | Phone signup marks an attacker-supplied email address as `is_email_verified=true` without mailbox verification.                                                                                                               | Source                                                  |
| **SESS-01**     | Medium   | The service worker caches authenticated user state for two hours; several fatal 401 paths clear tokens without purging that cache.                                                                                            | Both                                                    |
| **CSP-01/02**   | Medium   | Frontend and admin CSPs allow `'unsafe-inline'` scripts; frontend lacks `frame-ancestors` and `form-action`; admin `connect-src` allows any HTTPS/WSS host.                                                                   | Live + Source                                           |
| **DB-02/03**    | Medium   | RLS is dormant when the runtime connects as the table owner; PII encryption falls back to reversible `dev:` obfuscation and only phone is backfilled.                                                                         | Source (conditional on env/DB role)                     |
| **BE-03/04/05** | Medium   | Several admin routes bypass the canonical admin pipeline; 128 unguarded `pool.connect()` sites can crash Express 4 on pool exhaustion; session revocation has a 60-second fail-open window.                                   | Source                                                  |
| **INFRA-07/08** | Medium   | Compose ships Redis without a password, Postgres with a default password, and omits several required backend secrets, including `DB_ENCRYPTION_KEY`.                                                                          | Source                                                  |

### 1.3 Backlog reconciliation

Of the 31 findings recorded in `security-findings.json`:

- **13 fixed**
- **2 partially remediated**
- **15 open**
- **1 not currently exploitable**

The fixed set includes BE-01/02/06/07/08/09, CLIENT-01/07, DB-01, and INFRA-01/03/05/06. The open set includes the admin RBAC escalation (CLIENT-03), the PDF iframe issue (CLIENT-04), the RLS owner-dormancy issue (DB-02), and the Compose weaknesses (INFRA-07/08).

### 1.4 Positive controls verified

- The deployed student bundle uses current, non-vulnerable versions of DOMPurify (3.4.17), axios (1.20.0), and React Router (6.30.6); no `eval` or dynamic `Function` sink was found in that bundle. The admin bundle was subsequently fetched and reviewed (see §11 addendum): its live token-persistence behavior matches the source finding for AUTH-01; its full dependency set was not independently fingerprinted.
- No API keys, JWT secrets, Razorpay secrets, or service-role keys were found in the deployed student assets.
- Source maps return **403** on the frontend and admin hosts.
- CORS rejects an `https://evil.example` origin with **403** and returns `Access-Control-Allow-Origin` only for the allowlisted frontend origin, with `Access-Control-Allow-Credentials: true`.
- Auth endpoints return `Cache-Control: no-store`.
- HSTS with `includeSubDomains; preload` is present on all three live hosts.
- Admin host sends `X-Frame-Options: DENY`, `X-Robots-Tag: noindex, nofollow`, and a restrictive `frame-src`.
- Refresh-token rotation and replay detection exist in the backend; account lockout and rate limiting exist on auth and OTP flows.
- Backend SQL is overwhelmingly parameterized; no SQL injection sink was found in the reviewed routes. No command-injection or path-traversal sink was found in user-controlled request paths.
- Admin asset uploads now validate magic bytes against the declared MIME type and delete mismatches.
- Migration `157_remove_rls_is_null_bypass.sql` removes the `current_user_id_setting() IS NULL` fail-open clauses from the affected policies.
- Migration `162_force_rls_and_backfill_pii.sql` applies `FORCE ROW LEVEL SECURITY` to `users`, `two_factor_secrets`, `audit_logs`, `payments`, and `transactions`.
- `.gitignore` and the pre-commit hook now block `.env` files; a `no-env.yml` CI workflow also exists.
- The public history contains no `.env` path and no `M3 Key.txt` in any commit; only `.env.example` files appear.

---

## 2. Scope, surfaces, and method

### 2.1 In-scope surfaces

| Surface                  | Host / artifact                                              | Notes                                                                |
| ------------------------ | ------------------------------------------------------------ | -------------------------------------------------------------------- |
| Student frontend         | `https://trstprep.vercel.app`                                | Vercel static SPA, PWA, same-origin `/api/*` proxy to the backend    |
| Admin panel              | `https://trstprep-admin.vercel.app`                          | Vercel static SPA, admin-only UI, no working `/api/*` proxy observed |
| Backend API              | `https://trstprep-v-1.onrender.com`                          | Express API on Render, cookie + bearer auth, Socket.IO               |
| Apex domain              | `https://trstprep.com`, `https://www.trstprep.com`           | **NXDOMAIN at audit time**                                           |
| Source repository        | `github.com/premchadda/2.1`                                  | Public; HEAD `def658262fca6708f369be38c376105e4526d9f7`; 219 commits |
| Deployment configuration | `docker-compose.yml`, Dockerfiles, Nginx, CI, backup scripts | Source review only                                                   |

### 2.2 Live surface matrix

| Check                                | Frontend                                                                  | Admin                                                                                           | Backend                                                 |
| ------------------------------------ | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Root response                        | 200 HTML                                                                  | 200 HTML                                                                                        | n/a                                                     |
| `Content-Security-Policy`            | `script-src 'self' 'unsafe-inline' …`; no `frame-ancestors`/`form-action` | `script-src 'self' 'unsafe-inline'`; `connect-src 'self' https: wss: ws:`; no `frame-ancestors` | `frame-ancestors 'self'`                                |
| `X-Frame-Options`                    | `SAMEORIGIN`                                                              | `DENY`                                                                                          | `DENY` (conflicts with CSP `frame-ancestors 'self'`)    |
| HSTS                                 | `includeSubDomains; preload`                                              | `includeSubDomains; preload`                                                                    | `includeSubDomains; preload`                            |
| `X-Robots-Tag`                       | not set                                                                   | `noindex, nofollow`                                                                             | n/a                                                     |
| Source maps                          | 403                                                                       | 403                                                                                             | n/a                                                     |
| `robots.txt`                         | 200, references `https://trstprep.com/sitemap.xml`                        | n/a                                                                                             | n/a                                                     |
| `sitemap.xml`                        | 200                                                                       | n/a                                                                                             | n/a                                                     |
| `.well-known/security.txt`           | 200 **HTML** (SPA fallback), not a security.txt                           | n/a                                                                                             | n/a                                                     |
| `/api/health`                        | 200 JSON (proxied)                                                        | 200 **HTML** (SPA fallback)                                                                     | 200 JSON, minimal body                                  |
| `/api/auth/me` (unauthenticated)     | 401 JSON (proxied)                                                        | 200 **HTML** (SPA fallback)                                                                     | 401 JSON, `no-store`                                    |
| `/api/admin/stats` (unauthenticated) | not probed                                                                | not probed                                                                                      | 403 JSON                                                |
| `/api/status`, `/api/docs`           | not probed                                                                | not probed                                                                                      | 404 JSON                                                |
| CORS with evil Origin                | n/a                                                                       | n/a                                                                                             | 403                                                     |
| CORS with allowed Origin             | n/a                                                                       | n/a                                                                                             | 401 + `ACAO: https://trstprep.vercel.app` + credentials |
| Apex domain                          | NXDOMAIN                                                                  | n/a                                                                                             | n/a                                                     |

**Deployed build observed:** student bundle `index-BRMV2q1k.js`, admin main bundle `index-Cz-WfDmw.js`, admin CSS `index-CaczgWyk.css`. The live deployment was observed around commit `a5324e3c1f2dfd65cb7753b5e8183f56b97d4d84`; the repository HEAD is newer (`def6582…`, “fix(admin): remove @sentry/browser import to unblock Vercel build”). The backend deployment SHA is not exposed, so the live backend version could not be proven to match HEAD.

**Re-verified:** at ~05:35 UTC on 13 Nov 2026 the student bundle is unchanged and the admin main bundle `index-Cz-WfDmw.js` was fetched and confirms the AUTH-01 token-persistence behavior (see §11 addendum).

### 2.3 Method

- Cloudflare `security-audit` skill used in **guidance mode** because Node.js and an OS-enforced sandbox are unavailable in this environment.
- Read-only probing with `curl` and `git`; no authenticated requests, no destructive payloads, no writes to the repository.
- Full source review of:
  - backend auth, CSRF, admin RBAC, audit, rate limiting, database access, migrations, uploads, and payment routes;
  - frontend/admin auth providers, token persistence, API clients, service workers, XSS sinks, PDF viewer, export helpers;
  - `.env.example`, Dockerfiles, Compose, Nginx, CI workflows, deploy scripts, and backup scripts.
- 219-commit history fetched with `--filter=blob:none`; path-history checks for `.env`, `apps/backend/.env`, and `M3 Key.txt`.
- Eleven subagent deep reviews were used for the first live build; the remaining frontend/infrastructure reviews were completed manually after the subagent quota was exhausted.
- No dependency audit tool (`npm audit`, `pnpm audit`) or SAST tool could be run; dependency review was manual plus bundle/version fingerprinting.

---

## 3. Finding register

| ID            | Severity | Finding                                                                                              | Verification                                                 |
| ------------- | -------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **AUTH-01**   | **High** | Tokens returned in JSON and persisted in Web Storage (student: local/session; admin: `localStorage`) | Both (student + admin live bundles; re-verified 13 Nov 2026) |
| **AUTH-02**   | **High** | Admin self-role edit → arbitrary permission grant (`CLIENT-03`)                                      | Source                                                       |
| **AUTH-03**   | Medium   | Phone signup marks attacker-supplied email verified                                                  | Source                                                       |
| **SESS-01**   | Medium   | SW caches authenticated user state; fatal 401 paths do not purge                                     | Both                                                         |
| **CSP-01**    | Medium   | Frontend CSP allows inline script; no `frame-ancestors`/`form-action`                                | Live + Source                                                |
| **CSP-02**    | Medium   | Admin CSP allows inline script and broad `connect-src`; no `frame-ancestors`                         | Live + Source                                                |
| **ADMIN-01**  | Medium   | Admin PDF iframe uses `allow-scripts allow-same-origin` with arbitrary URL                           | Source (`CLIENT-04`)                                         |
| **DB-02**     | Medium   | RLS dormant under owner connection                                                                   | Source (`DB-02`)                                             |
| **DB-03**     | Medium   | PII encryption fail-open to reversible `dev:`; only phone backfilled                                 | Source (`DB-03`)                                             |
| **BE-03**     | Medium   | Out-of-pipeline admin routes bypass RBAC/audit/CSRF/origin/API key                                   | Source (`BE-03`)                                             |
| **BE-04**     | Medium   | Unguarded `pool.connect()` can crash the process                                                     | Source (`BE-04`)                                             |
| **BE-05**     | Medium   | 60-second fail-open session cache on missing session row                                             | Source (`BE-05`)                                             |
| **INFRA-07**  | Medium   | Redis unauthenticated; Postgres default password                                                     | Source (`INFRA-07`)                                          |
| **INFRA-08**  | Medium   | Compose omits required backend secrets (`DB_ENCRYPTION_KEY`, payments, SMTP, admin key, app DB URL)  | Source (`INFRA-08`)                                          |
| **CLIENT-02** | Low      | Multi-tab refresh race can wipe a rotated session                                                    | Source (`CLIENT-02`)                                         |
| **CLIENT-05** | Low      | Profile banner URL interpolated into CSS `url()`                                                     | Source (`CLIENT-05`)                                         |
| **CLIENT-06** | Low      | Export-window HTML injection via `filename` (currently static call sites)                            | Source (`CLIENT-06`)                                         |
| **CLIENT-08** | Low      | Admin service worker uses `autoUpdate` and can reload mid-session                                    | Source (`CLIENT-08`)                                         |
| **INFRA-02**  | Low      | Docker app-dir contexts + `workspace:*` dependencies                                                 | Source (`INFRA-02`)                                          |
| **INFRA-04**  | Low      | Nginx lacks `set_real_ip_from`/`real_ip_header`                                                      | Source (`INFRA-04`)                                          |
| **INFRA-09**  | Low      | CI lacks top-level `permissions`; semgrep image unpinned                                             | Source (`INFRA-09`)                                          |
| **INFRA-10**  | Low      | Backup retention filter never matches; no `umask`                                                    | Source (`INFRA-10`)                                          |
| **INFRA-11**  | Low      | README advertises `VITE_ADMIN_API_KEY`                                                               | Source (`INFRA-11`)                                          |
| **TRUST-01**  | Low      | `trust proxy 1` assumes one proxy hop                                                                | Source                                                       |
| **REDIR-01**  | Low      | HTTPS redirect builds URL from `req.headers.host`                                                    | Source                                                       |
| **INFO-01**   | Low      | `security.txt` returns SPA HTML; robots/sitemap point at NXDOMAIN apex                               | Live                                                         |

**Counts:** 2 High, 12 Medium, 12 Low, plus informational observations in §6.3.

---

## 4. High findings

### AUTH-01 — Tokens are returned in JSON and persisted in Web Storage

**Severity: High**  
**Verification: Both (student and admin live bundles + source; re-verified live at ~05:35 UTC on 13 Nov 2026 — see §11)**

#### What is happening

The backend authenticates browsers with httpOnly cookies, but it also returns the access token and refresh token in the JSON response body. The student frontend then writes both tokens into Web Storage:

- `apps/frontend/src/shared/providers/authSession.js:125-162` — `applyAuthSession()` writes `trstprep_token` and `trstprep_refresh_token` to `localStorage` when `rememberMe` is true, otherwise to `sessionStorage`. It also removes the opposite tier’s copies.
- `apps/frontend/src/features/auth/Login.jsx:59` — the login form defaults `rememberMe` to **true**, so the default student login persists both tokens in `localStorage`.
- `apps/frontend/src/shared/providers/AuthProvider.jsx` calls `applyAuthSession()` on password login, Google login, 2FA completion, signup, and token refresh.
- The deployed student bundle `index-BRMV2q1k.js` contains reads/writes for `trstprep_refresh_token` from both storage tiers, confirming the live build still has this behavior.

The backend returns the tokens at:

- `apps/backend/src/modules/auth/auth.controller.js:462-463` (login)
- `:714-715` (register)
- `:933-934` (2FA completion)
- `:1271-1273` (refresh)

At the same time, the backend sets httpOnly cookies via `setAuthCookies()` at `:438`, `:670`, `:910`, `:1253`, and `:2615`. The live frontend proxies `/api/*` to the backend on the same origin (`https://trstprep.vercel.app/api/health` returns the backend’s JSON), so the cookie path is viable and the body-token fallback is unnecessary for the web app.

The admin panel is worse relative to its own stated design:

- `apps/admin-panel/src/shared/providers/authSession.js:52-56` contains a comment saying tokens live in **sessionStorage ONLY** and that “localStorage is read as a legacy migration path only”.
- The same function at `:66-71` writes `trstprep_token` and `trstprep_refresh_token` to **both** `sessionStorage` and `localStorage` unconditionally.
- `apps/admin-panel/src/shared/providers/AuthProvider.jsx:158`, `:224`, and `:279` call `applyAuthSession()` on login/refresh/2FA paths.
- **Live confirmation (13 Nov 2026, ~05:35 UTC):** the deployed admin bundle `index-Cz-WfDmw.js` contains unconditional `localStorage.setItem("trstprep_token",e)` and `localStorage.setItem("trstprep_refresh_token",t)` calls on session apply, and the token reader falls back from `sessionStorage` to `localStorage` on read. Both storage tiers contain the refresh token after the admin’s next login.

#### Impact

- Any script that runs in the origin — a stored/reflected XSS, a compromised third-party script, a malicious browser extension with page access, or a supply-chain compromise — can read the refresh token and maintain access long after the tab closes.
- The admin panel’s `localStorage` refresh token gives that script persistent admin access, not just a tab-scoped session.
- The httpOnly cookie hardening is undermined: the application deliberately hands the same credentials to JavaScript.
- “Remember me” being true by default means the higher-risk persistence tier is the default for students.
- This amplifies every other XSS-adjacent issue in this report (CSP `'unsafe-inline'`, PDF viewer, export HTML, banner CSS).

This is not a theoretical “XSS would be bad anyway” finding: the application is storing long-lived refresh credentials in the one storage tier that XSS can read, while a safer httpOnly-cookie design is already implemented and works on the live same-origin proxy.

#### Remediation

1. **Stop returning `token` and `refreshToken` in JSON to browser clients.** Keep the httpOnly cookie flow as the only web credential path. If native/mobile clients need body tokens, put them behind a separate client/audience or endpoint that is not served to the web origin.
2. **Remove all Web Storage token writes** from `apps/frontend/src/shared/providers/authSession.js` and `apps/admin-panel/src/shared/providers/authSession.js`. Keep access tokens in memory only if a bearer header is still required.
3. **Clear legacy keys on startup and logout:** `trstprep_token`, `trstprep_auth_token`, `trstprep_refresh_token` from both `localStorage` and `sessionStorage`, in addition to the existing cleanup.
4. Ensure cookies are `HttpOnly; Secure; SameSite=Lax` (or `Strict` where compatible); keep the existing CSRF header/body validation and origin checks.
5. Treat this as a **credential-rotation event**: invalidate all existing refresh tokens/sessions after deployment, because any token previously stored in a browser may already have been copied.
6. Add a CI/static check that fails if `trstprep_refresh_token` or `trstprep_token` is written to `localStorage`/`sessionStorage` in web code.

#### Retest

- Log in with “remember me” on and off; inspect `localStorage` and `sessionStorage`; neither should contain an access or refresh token.
- Confirm `document.cookie` does not expose the auth cookies.
- Confirm refresh still works through the same-origin `/api` proxy with storage empty.
- Confirm the admin panel works with `localStorage` cleared and only the httpOnly cookie present.

---

### AUTH-02 — Admin can edit their own role and grant themselves arbitrary permissions

**Severity: High**  
**Verification: Source (backend HEAD); deployed admin version not confirmed**

#### What is happening

The canonical admin pipeline is applied globally in `apps/backend/src/api/routes/admin.js:68-76`:

```
normalizeFields → restrictAdminOrigin → validateAdminApiKey → protect
→ admin → adminLimiter → validateCsrfToken → loadAdminPermissions
→ requireAdminPermission
```

`adminRolesRoutes` is mounted inside that pipeline at `admin.js:104`. On paper, role management is therefore permission-gated. The flaw is in how the resource is derived and what the role-update endpoint allows.

1. **`roles` is mapped to the `users` resource.**  
   `apps/backend/src/middleware/admin-permission.middleware.js:12` maps `users`, `enrollments`, `sessions`, `roles`, and `permissions` to `"users"`. A caller with `users:edit` therefore satisfies the permission check for `PUT /api/admin/roles/:id`.

2. **The default admin tier contains `users:edit`.**  
   `admin-permission.middleware.js:104-120` grants `DEFAULT_ADMIN_TIER_PERMISSIONS`, including `users:view/create/edit/delete`, to any `isAdmin` user with no explicit RBAC rows. A “limited” legacy admin therefore has the exact permission needed to reach role management.

3. **`PUT /roles/:id` has no self-role guard.**  
   `apps/backend/src/api/routes/admin-roles.js:289-444` accepts a role ID and optional `permissions` array. It checks that the role exists, updates its name/description, deletes the existing `role_permissions` rows, and inserts the resolved new ones. It never checks whether the role is assigned to `req.user.id`.

4. **The wildcard guard only blocks the literal `*` / `*:*`.**  
   `admin-roles.js:341-379` rejects a permission whose string is exactly `"*"`, whose name/id is `"*"`, or whose `resource:action` is `"*:*"`. It does **not** reject granular permissions. `resolvePermissionIds()` at `:114-147` resolves any name or `resource:action` present in the `permissions` table. The table contains `settings:edit`, `roles:edit`, `audit_logs:delete`, `tests:edit`, `users:delete`, `analytics:edit`, and the other seeded rows. An attacker can add all of them to their own role.

5. **`/assign` has a self-assign guard, but `PUT /roles/:id` bypasses it.**  
   `admin-roles.js:587-592` explicitly blocks assigning a role to `req.user.id` through the assign endpoint. The update endpoint has no equivalent check, so the guard is only cosmetic.

6. **The permission cache is not invalidated on role update.**  
   `invalidateAdminPermissionsCache()` is called at `:672` and `:718` in the assign/unassign handlers, but not in the `PUT /roles/:id` handler. The attacker’s existing permissions remain cached for up to 60 seconds (`PERMISSIONS_CACHE_TTL_MS = 60_000`), after which the newly granted permissions load from the database.

#### Exploit chain (authorization-level, no payload needed)

1. Attacker holds an admin account whose role grants only `users:edit` (or the default admin tier, which includes it).
2. Attacker calls `GET /api/admin/roles` (allowed by `users:view`) and identifies a role assigned to their own account, or calls `GET /api/admin/roles/:id/users`.
3. Attacker calls `PUT /api/admin/roles/:id` with a `permissions` array containing `settings:edit`, `roles:edit`, `tests:edit`, `audit_logs:delete`, etc.
4. The endpoint replaces the role’s permissions. After the 60-second cache TTL, `loadAdminPermissions` returns the expanded set.
5. The attacker now has control over settings, tests/content, roles, and audit logs — effectively full administrative capability, even though the literal `*` was never granted.

This is a **privilege escalation from a limited admin to a full admin**, not merely a UI bug. The committed finding `CLIENT-03` described the UI side; the backend route is the enforcement gap that makes it real.

#### Remediation

1. **Map role/permission routes to a dedicated `roles` resource**, not `users`. `resourceForPath()` should return `"roles"` for `roles` and `"permissions"`, and admin role management should require `roles:edit`/`roles:create`/`roles:delete`.
2. **Block self-role modification in `PUT /roles/:id`:** query `user_roles` for `(role_id = :id AND user_id = :req.user.id)` and return 403. Do the same for any role currently assigned to the caller, not just the literal `assign` endpoint.
3. **Enforce a subset rule:** the caller may only grant permissions the caller already holds. Reject any requested permission outside the caller’s set, including granular rows. Wildcard `*` should require an explicit superadmin flag, not merely a wildcard row.
4. **Validate every requested permission against an allowlist** and reject unknown names instead of silently ignoring them.
5. **Invalidate the permission cache for every affected user** inside/after the transaction, not only on assign/unassign.
6. **Audit role mutations** with actor, target role, before/after permission sets; make the audit record tamper-evident.
7. Add regression tests:
   - admin with only `users:edit` gets 403 on `PUT /roles/:id`;
   - admin cannot add a permission they do not hold;
   - admin cannot edit a role assigned to themselves;
   - cache invalidation takes effect immediately.

---

## 5. Medium findings

### AUTH-03 — Phone signup marks an attacker-supplied email as verified

**Severity: Medium**  
**Verification: Source**

**Evidence.** `apps/backend/src/api/routes/phoneAuth.js:291-330` accepts an optional `email`, stores it as `finalEmail`, and inserts the user with `is_email_verified = true`. The comment at `:319-325` admits the supplied email “is still stored UNVERIFIED-equivalent in practice” but the code marks it verified so the production email-verification gate does not block phone-authed users. The same flag is set on the existing-user update at `:366` and on the phone-update path at `:652`. Email uniqueness is checked at `:303-313`, so a victim cannot later register the same address.

**Impact.** An attacker can claim a victim’s email address as “verified” on an account controlled by the attacker’s phone. This breaks the meaning of the verified-email flag, can block the victim from registering, can misroute notifications/receipts, and can confuse account-recovery and support flows. It is not a direct takeover of the victim’s existing account because email uniqueness prevents duplicate registration, but it is an identity-integrity and abuse issue.

**Remediation.** Set `is_email_verified = false` for any caller-supplied email; only the synthetic `<phone>@trstprep.local` address may be treated as verified-by-possession. Send a verification email and require verification before verified-email-only features. Do not flip the flag on phone updates. Add a regression test that a phone signup with `email=victim@example.com` produces `is_email_verified = false`.

---

### SESS-01 — Service worker caches authenticated user state; some fatal 401 paths do not purge it

**Severity: Medium**  
**Verification: Both**

**Evidence.** `apps/frontend/vite.config.js:255-265` registers a `NetworkFirst` route for `/api/users/profile`, `/api/users/dashboard`, `/api/notifications`, and `/api/attempted-tests`, using cache `api-user-state-v2`, `networkTimeoutSeconds: 3`, `maxEntries: 30`, `maxAgeSeconds: 7200`. The live `sw-frontend-now.js` contains the same route and cache name.

`apps/frontend/src/shared/providers/AuthProvider.jsx:113-185` implements `purgeUserCaches()` and calls it from `endSession()` (explicit logout) and successful login. But several fatal paths call `clearAuthTokens()` only:

- `:220` (refresh failure)
- `:253` and `:285` and `:295` (bootstrap `/me` failures)
- `:317` (session-invalid path)
- `:647` (profile update 401 path)

Those paths remove tokens but leave the QueryClient and service-worker caches intact.

**Impact.** On a shared browser, after a fatal 401, the next user can see the previous user’s cached profile/dashboard/notifications/attempted tests if the network is slow (>3s) or offline. The server still enforces authorization for fresh requests, so this is client-side data disclosure rather than a server-side auth bypass, but it is exactly the kind of cross-account leak the `purgeUserCaches` comment was written to prevent.

**Remediation.** Prefer `NetworkOnly` for all authenticated `/api/users/*`, notifications, and attempted-tests endpoints. If offline support is required, key cache entries by user/session and encrypt them at rest; purge on every `clearAuthTokens()` call, on `storage` events, and on `visibilitychange` when the session is gone. Centralize teardown so no 401 path can bypass it.

---

### CSP-01 — Frontend CSP allows inline scripts and does not restrict framing or form targets

**Severity: Medium**  
**Verification: Live + Source**

**Evidence.** The live header and `apps/frontend/vercel.json:36` use:

```
default-src 'self';
script-src 'self' 'unsafe-inline' https://accounts.google.com https://checkout.razorpay.com https://apis.google.com;
...
img-src 'self' data: blob: https:;
...
```

There is no `frame-ancestors` and no `form-action`. `X-Frame-Options: SAMEORIGIN` is present, which limits framing to same-origin but does not express the stronger `frame-ancestors 'none'`. `script-src 'unsafe-inline'` means any HTML injection that reaches a script context executes without a nonce/hash barrier.

**Impact.** CSP is not a substitute for output encoding, but it is the last line of defense against XSS. With `'unsafe-inline'`, a stored/reflected injection in a third-party widget or a future code path that uses `dangerouslySetInnerHTML` is much more likely to execute. The missing `form-action` allows injected forms to post to external origins. The missing `frame-ancestors` leaves clickjacking protection to the legacy header.

**Remediation.** Remove `'unsafe-inline'` from `script-src` using hashes for the small inline bootstrap or a nonce at the edge; add `frame-ancestors 'none'` (or `'self'` if embedding is required) and `form-action 'self'`; narrow `img-src https:` if possible; keep `object-src 'none'` and `base-uri 'self'`. Verify Razorpay/Google integrations still work after tightening.

---

### CSP-02 — Admin CSP allows inline scripts and any HTTPS/WSS connect target

**Severity: Medium**  
**Verification: Live + Source**

**Evidence.** `apps/admin-panel/vercel.json:22` and the live admin header use:

```
script-src 'self' 'unsafe-inline';
connect-src 'self' https: wss: ws:;
frame-src 'self' blob: data: https:;
```

There is no `frame-ancestors`; framing is blocked by `X-Frame-Options: DENY`, which is good but not equivalent to a CSP directive. `connect-src https:` permits exfiltration to any HTTPS host if script execution occurs. `frame-src https:` permits embedding arbitrary HTTPS content.

**Impact.** An XSS in the admin origin can execute inline and send data to any HTTPS endpoint. The admin panel is the highest-value origin because it manages users, content, payments, and settings. `X-Frame-Options: DENY` mitigates clickjacking; the main risk is script execution and exfiltration.

**Remediation.** Remove `'unsafe-inline'`; add `frame-ancestors 'none'`; restrict `connect-src` to `'self'` plus the exact API/socket origins; restrict `frame-src` to the PDF/media origins actually needed; add `form-action 'self'`. Keep `X-Frame-Options: DENY` as defense in depth.

---

### ADMIN-01 — Admin PDF viewer uses `allow-scripts allow-same-origin` with arbitrary URL

**Severity: Medium**  
**Verification: Source (CLIENT-04)**

**Evidence.** `apps/admin-panel/src/shared/components/common/PDFViewer.jsx:137-142`:

```jsx
<iframe
  src={src}
  ...
  sandbox="allow-scripts allow-same-origin"
/>
```

`src` comes from `pdfData`/`rawUrl` supplied by the study-material feature. The `allow-scripts` + `allow-same-origin` combination defeats the sandbox for same-origin content: a document loaded from the app origin can script the parent, read cookies/storage, and call admin APIs with the admin’s session. `blob:` and `data:` URLs are also accepted by the surrounding logic/`frame-src`.

**Impact.** If an attacker can influence the PDF URL or upload content that is served from the app origin (for example a “PDF” that is actually HTML, or a same-origin blob), the admin’s session can be used to perform admin actions. This requires an admin to open the document, so it is an interaction/UI-injection issue rather than an unauthenticated one.

**Remediation.** Remove `allow-same-origin`; use `sandbox=""` or a minimal `allow-scripts` only with a **separate** document origin. Restrict `src` to an allowlisted object-storage host and `https:` scheme; reject `blob:`/`data:` for admin documents. Serve PDFs with `Content-Type: application/pdf`, `Content-Disposition: attachment` or `inline` only for PDF, and `X-Content-Type-Options: nosniff`. Add a CSP `sandbox`/`frame-src` allowlist.

---

### DB-02 — RLS is dormant when the runtime connects as the table owner

**Severity: Medium**  
**Verification: Source (DB-02); production role state not observable**

**Evidence.** `apps/backend/config/database-replicas.js:44-51`:

```js
const ownerConnectionUrl = sanitizeDatabaseUrl(process.env.DATABASE_URL);
const appConnectionUrl =
  sanitizeDatabaseUrl(process.env.DATABASE_APP_URL) || null;
const writeConnectionUrl = appConnectionUrl || ownerConnectionUrl;
```

If `DATABASE_APP_URL` is unset, the runtime uses the owner/superuser connection. In PostgreSQL, table owners bypass RLS unless `FORCE ROW LEVEL SECURITY` is set. Migration `162` forces RLS on only five tables (`users`, `two_factor_secrets`, `audit_logs`, `payments`, `transactions`); the other tenant tables remain owner-bypassable. `docker-compose.yml` does not set `DATABASE_APP_URL` for the backend services.

**Impact.** RLS is the tenant-isolation backstop for user-owned rows (`question_notes`, drill sessions, attempts, bookmarks, etc.). If the application runs as the owner, an application-layer authorization mistake or SQL injection becomes cross-tenant data access. A compromised app process also has owner rights and can disable policies. The `FORCE RLS` tables are better protected, but the rest are not.

**Remediation.** Provision a restricted `trstprep_app` role with no `BYPASSRLS` and no table ownership; grant only the required DML/sequence privileges. Set `DATABASE_APP_URL` in every production deployment and make the backend **fail closed** if it is missing in production. Extend `FORCE ROW LEVEL SECURITY` to all tenant tables and add a startup assertion that `current_user` is not the owner and `rolbypassrls` is false. Keep the owner connection for migrations only.

---

### DB-03 — PII encryption falls back to reversible obfuscation and only phone is backfilled

**Severity: Medium**  
**Verification: Source (DB-03); production key state not observable**

**Evidence.** `apps/backend/src/shared/utils/piiCrypto.js:15-53`:

- `getKey()` returns `null` in production if `DB_ENCRYPTION_KEY` / `PGCRYPTO_KEY` is missing or shorter than 16 characters.
- `encryptPii()` then returns `"dev:" + base64(value)` — reversible obfuscation, not encryption.
- `apps/backend/src/modules/users/user.routes.js:395-399` writes `*_enc` columns using `encryptPii()` for phone/Dob/location/education/bio.
- `apps/backend/src/api/routes/phoneAuth.js:282` encrypts phone, but the same insert/update at `:330` and `:652` also stores plaintext `phone` and `mobile`.
- `162_force_rls_and_backfill_pii.sql` backfills only `phone_enc`; the other shadow columns are not backfilled by that migration.
- `docker-compose.yml` does not inject `DB_ENCRYPTION_KEY` into the backend services.

**Impact.** If the key is absent, “encrypted” columns contain reversible `dev:` blobs and the plaintext columns remain populated. A database read/backup leak exposes phone numbers and other PII directly. Even with the key present, historical rows outside `phone_enc` may remain plaintext.

**Remediation.** In production, **fail startup** if `DB_ENCRYPTION_KEY` is missing or weak; never fall back to `dev:` outside tests. Backfill every `*_enc` column and remove plaintext duplicates, or keep a hash for lookup. Stop writing plaintext `phone`/`mobile` when `phone_enc` is used, or document a migration plan. Add a versioned key id and rotation procedure. Verify the key is present in the Render environment and in Compose/secrets.

---

### BE-03 — Out-of-pipeline admin routes bypass RBAC, audit, CSRF, origin, or API-key checks

**Severity: Medium**  
**Verification: Source (BE-03 residual)**

**Evidence.** Several admin-capable routes are not under the canonical `/api/admin` pipeline:

- `/api/practice/reports/admin/all` and `/api/practice/reports/admin/:id/status` (`practice.js:2816`, `:2873`) and `/api/practice/bookmarks/admin/all` (`:2915`) use only `protect, admin`. The `/api/practice` mount has CSRF validation (`app-port5001.js:1145`), but these routes do not run `loadAdminPermissions`/`requireAdminPermission`, origin restriction, API-key validation, or the admin audit middleware. Any admin, including a read-only role, can read all reports/bookmarks and change report status.
- `/api/stages` mutations (`stages.js:324-869`) use `adminMutation` = `restrictAdminOrigin, validateAdminApiKey, protect, admin, audit` but **not** `requireAdminPermission`. Any admin can initialize/sync/reorder/delete stages regardless of RBAC role.
- `/api/fortspy` is mounted at `app-port5001.js:1168` without `validateCsrfToken` or the admin pipeline; selected routes use `protect, admin` only. There is no RBAC, origin restriction, API-key check, or audit on those routes.

**Impact.** The RBAC model is only as strong as its least-protected admin route. A limited admin can perform stage/fortspy mutations and read/modify practice reports outside the permission matrix, and those actions may not appear in the admin audit trail. This weakens both least privilege and non-repudiation.

**Remediation.** Move these routes under the `/api/admin` pipeline or explicitly add `restrictAdminOrigin`, `validateAdminApiKey`, `validateCsrfToken`, `loadAdminPermissions`, `requireAdminPermission`, and `auditMiddleware`. Add integration tests that a read-only admin gets 403 on every mutation.

---

### BE-04 — Unguarded `pool.connect()` can crash the process under pool exhaustion

**Severity: Medium**  
**Verification: Source (BE-04)**

**Evidence.** There are 128 `await pool.connect()` sites in the backend. Many acquire a client **before** entering `try`, for example `apps/backend/src/api/routes/admin-roles.js:596`:

```js
const client = await pool.connect();

try {
  await client.query("BEGIN");
  ...
} finally {
  if (client) client.release();
}
```

If the pool is exhausted, `pool.connect()` rejects outside the `try`. Express 4.18.2 does not automatically catch rejected promises from async handlers, so this becomes an unhandled rejection. Depending on the Node process flags, that can terminate the process, and in any case it produces a 500 without releasing resources.

**Impact.** An attacker who can generate enough concurrent slow queries (large exports, report queries, role/user operations) can exhaust the pool and crash or degrade the API. This is a availability/DoS issue with a reliability dimension.

**Remediation.** Introduce a `withClient()` helper that acquires inside `try/finally`, or move every `pool.connect()` inside the existing `try`. Add a global async wrapper for Express 4 routes (or upgrade to Express 5). Set a bounded pool queue with a timeout, add `pool.on('error')` handling, and add a `process.on('unhandledRejection')` logger as a last resort (not a substitute for fixing the sites). Prioritize admin/export/report routes.

---

### BE-05 — Session revocation has a 60-second fail-open window

**Severity: Medium**  
**Verification: Source (BE-05)**

**Evidence.** `apps/backend/src/middleware/auth.middleware.js:547-561`: when a JWT contains a `sessionId` but the session row is missing, the middleware allows the request and writes a **60-second provisional cache entry** so ops can investigate. The comment explicitly calls it a “bounded fail-open”.

**Impact.** If a session is deleted to revoke a compromised account, the stolen JWT remains usable for up to 60 seconds. In a high-risk revocation (admin compromise, payment fraud), 60 seconds is enough to perform destructive actions. The window is bounded and logged, but fail-open is the wrong default for revocation.

**Remediation.** Fail closed with 401 for missing session rows. If the provisional behavior is required for a migration, restrict it to idempotent GETs, require a signed “session migrated” marker, lower the window, and alert loudly. Add a metric for provisional accepts and a test that a deleted session is rejected immediately.

---

### INFRA-07 — Redis is unauthenticated and Postgres has a default password

**Severity: Medium**  
**Verification: Source (INFRA-07)**

**Evidence.** `docker-compose.yml:259` starts Redis with:

```
redis-server --appendonly yes --maxmemory 256mb --maxmemory-policy noeviction
```

No `--requirepass`, no ACL, no TLS. Redis is used for OTP storage, lockout counters, rate limits, and session cache. `docker-compose.yml:270` sets `POSTGRES_PASSWORD=${POSTGRES_PASSWORD:-postgres}` — a default password if the environment variable is absent.

**Impact.** Any container/network foothold or SSRF that reaches Redis can read/modify OTPs, reset lockouts, poison session cache, and bypass rate limits. A default Postgres password is a trivial credential if the database port is exposed or a network pivot occurs. Compose networks reduce exposure but are not a security boundary against a compromised container.

**Remediation.** Require `REDIS_PASSWORD` and start Redis with `--requirepass` (and TLS where supported); bind Redis to the private network only; use ACLs per service. Remove the Postgres password default and fail Compose if `POSTGRES_PASSWORD` is unset. Use a secrets manager or Docker secrets, not `.env` in the repo. Rotate any credentials that may have used the defaults.

---

### INFRA-08 — Compose omits required backend secrets

**Severity: Medium**  
**Verification: Source (INFRA-08)**

**Evidence.** The backend services in `docker-compose.yml:38-50`, `:91-99`, and `:143-151` receive only `NODE_ENV`, `ENFORCE_HTTPS`, `PORT`, `DATABASE_URL`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `FRONTEND_URL`, `REDIS_URL`, and `INSTANCE_ID`. They do **not** receive:

- `DB_ENCRYPTION_KEY` / `PGCRYPTO_KEY` (drives DB-03)
- `DATABASE_APP_URL` (drives DB-02)
- `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / webhook secret
- SMTP credentials
- `ADMIN_API_KEY`
- cookie secrets / `COOKIE_SECRET`
- `SENTRY_DSN` / telemetry settings
- `CORS_ORIGINS` if the code supports it

The backend has fallbacks for some of these, but the fallbacks are precisely the risky paths: `dev:` PII obfuscation, owner DB connection, payments disabled, email disabled, admin API-key validation skipped or failing closed.

**Impact.** A Compose-based deployment silently runs with a weaker security posture than intended. The missing `DB_ENCRYPTION_KEY` and `DATABASE_APP_URL` directly cause DB-03 and DB-02. Missing payment/SMTP/admin keys cause feature failures that operators may “fix” by disabling checks.

**Remediation.** Inject all required variables via `env_file` or Docker secrets; add a boot-time schema that fails production startup when required secrets are absent; document the full variable matrix in `.env.example`; add a `docker compose config`/CI check that asserts the variables are present for the production profile.

---

## 6. Low and informational findings

### 6.1 Client and session

**CLIENT-02 — Multi-tab refresh race (Low).** `apps/admin-panel/src/shared/providers/AuthProvider.jsx:134-162` reads the refresh token, rotates it, and writes the new one. Two tabs can race: tab A rotates and invalidates the old token; tab B replays the old token; the backend’s replay detection may revoke the whole session. Use a `BroadcastChannel`/`localStorage` lock, a short grace window for the previous token, or a single-flight refresh coordinator.

**CLIENT-05 — Profile banner CSS URL injection (Low).** `apps/frontend/src/pages/dashboard/profile/ProfileHeader.jsx:52,76` interpolates `user.banner` into a CSS `backgroundImage` value. `user.banner` is a user-controlled URL string (up to 500 chars). A crafted value can break out of `url()` and cause the browser to fetch an attacker-controlled resource (CSS exfiltration/SSRF from the browser). It is self-profile only in the current UI, so impact is low. Validate the URL scheme/host and render with an `<img>` tag or a CSS-safe `url("…")` encoder.

**CLIENT-06 — Export HTML injection (Low; not currently reachable).** `apps/frontend/src/pages/tests/Leaderboard.jsx:600` interpolates `filename` unescaped into a `document.write`-style export window. All current call sites pass static strings (`"my-test-history"`, `"practice-breakdown"`, `"videos-watched"`), so there is no attacker-controlled input today. Still escape the value and build the document with DOM APIs to avoid a future regression.

**CLIENT-08 — Admin service worker auto-update (Low).** `apps/admin-panel/vite.config.js:42` uses `registerType: "autoUpdate"`. The generated client can reload the page when a new worker activates, potentially mid-form or mid-upload. Switch to `"prompt"` and defer reloads while a form/modal is active, mirroring the student app’s `registerType: "prompt"` at `apps/frontend/vite.config.js:134`.

### 6.2 Infrastructure and delivery

**INFRA-02 — Docker workspace build context (Low).** `docker-compose.yml` builds `frontend` and `admin-panel` from `./apps/frontend` and `./apps/admin-panel`, but both package files depend on `@trstprep/shared-config` and `@trstprep/shared-hooks` via `workspace:*`. An app-dir build context does not include the workspace root/packages, so the image build can fail or resolve stale packages. Use the repository root as the build context, set `dockerfile: apps/frontend/Dockerfile`, and copy the workspace manifests/packages. Verify `docker compose build` in CI.

**INFRA-04 — Nginx real-IP resolution (Low).** `deploy/nginx/nginx.conf` has no `set_real_ip_from` / `real_ip_header`. Behind another proxy/CDN, `$remote_addr` is the proxy IP, so the metrics allowlist (`allow 10.0.0.0/8`, etc.) and rate-limit keys see the proxy rather than the client. Configure trusted proxy CIDRs and `real_ip_header X-Forwarded-For`; do not trust arbitrary XFF.

**INFRA-09 — CI token permissions and image pinning (Low).** Workflows do not declare a top-level `permissions: contents: read`, so the default `GITHUB_TOKEN` may be broader than needed. GitHub Actions are already SHA-pinned (good), but the semgrep container image `semgrep/semgrep` is referenced without a tag/digest. Add least-privilege `permissions`, keep actions SHA-pinned, pin the semgrep image by digest, and set `persist-credentials: false` on checkouts that do not push.

**INFRA-10 — Backup retention and permissions (Low).** `deploy/backup-db.sh:57` uses `find "$BACKUP_DIR" -name '*.dump' -mtime "+$RETENTION_DAYS" ! -name "*-sun-*.*" -delete`. The `*-sun-*` exclusion never matches the actual filename pattern, so Sunday backups are deleted with the rest (or retention behaves unexpectedly). The script also lacks `umask 077`, so dumps may be world-readable. Add `umask 077`, encrypt backups, verify the retention pattern, and test restore.

**INFRA-11 — Documentation advertises a browser-exposed admin key (Low).** `README.md` still documents `VITE_ADMIN_API_KEY`, which would embed the admin API key in the public frontend bundle. The current frontend does not use it (admin calls go through the admin app/server-side key), but the documentation invites a dangerous configuration. Remove it and replace it with a warning that `ADMIN_API_KEY` must never be a `VITE_*` variable.

### 6.3 Edge, configuration, and informational observations

**TRUST-01 — `trust proxy 1` assumes exactly one hop (Low).** `apps/backend/src/app-port5001.js:276` sets `app.set("trust proxy", 1)`. On Render/Vercel there may be more than one proxy hop, or the immediate peer may not sanitize `X-Forwarded-For`. This affects `req.ip`, rate-limit keys, lockout keys, and audit logs. Configure explicit trusted proxy CIDRs or a hop count verified against the actual topology; add a test that a spoofed XFF does not change the rate-limit identity.

**REDIR-01 — Host-header-based HTTPS redirect (Low).** `app-port5001.js:353` redirects to `https://${req.headers.host}${req.url}` when `X-Forwarded-Proto` is not `https`. If an attacker can control the `Host` header through the proxy, the redirect can point to an attacker domain (open redirect/poisoning). Use an allowlisted canonical host or `FRONTEND_URL`. `assets.js:59` redirects to a resolved asset URL and is guarded by `isRedirectable()`, so it is lower risk; keep that validation.

**INFO-01 — `security.txt` and canonical-domain metadata (Low).** `https://trstprep.vercel.app/.well-known/security.txt` returns the SPA HTML with status 200, not an RFC 9116 security.txt. `robots.txt` and `sitemap.xml` reference `https://trstprep.com`, which is **NXDOMAIN** at audit time. Publish a real `security.txt` (with `Contact`, `Expires`, `Canonical`) and either restore the apex DNS or update the canonical URLs to the deployed host.

**INFO-02 — Admin `/api/*` falls back to SPA HTML (Informational).** `https://trstprep-admin.vercel.app/api/health` and `/api/auth/me` return 200 `text/html` (the admin `index.html`), not JSON. The admin app does not appear to use a same-origin API proxy, so this is likely a hosting rewrite artifact. It is not a direct vulnerability, but it can cause confusing client behavior and masks 404s. Add an explicit rewrite/404 for `/api/*` on the admin host.

**INFO-03 — Backend deployment SHA not exposed (Informational).** The backend does not expose a version/commit endpoint. The live API behavior was verified, but the deployed commit could not be proven to match `def6582…`. Add a minimal authenticated build-info endpoint or deployment metadata so future audits can pin the backend version.

**INFO-04 — Framing-header mismatch (Informational).** The backend sends `X-Frame-Options: DENY` with CSP `frame-ancestors 'self'`; the frontend sends `X-Frame-Options: SAMEORIGIN` with no `frame-ancestors`; the admin sends `X-Frame-Options: DENY` with no `frame-ancestors`. Standardize on `frame-ancestors 'none'` (or `'self'` only where embedding is required) and keep XFO consistent.

---

## 7. Committed-finding reconciliation (31 findings)

Status key: **Fixed** = the reported defect is no longer present in HEAD/live; **Partial** = a material part remains; **Open** = still present; **Not exploitable** = code pattern remains but current call sites do not expose it.

| #   | Committed finding                                      | Severity | Status              | Evidence / notes                                                                                                                                                                   |
| --- | ------------------------------------------------------ | -------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `BE-01` CSRF cookie bypass                             | High     | **Fixed**           | CSRF middleware no longer accepts `req.cookies._csrf_token` as a candidate; header/body only.                                                                                      |
| 2   | `BE-02` CSRF omitted on test engine/session revocation | High     | **Fixed**           | `/api/attempt` and `/api/sessions` now include `validateCsrfToken` (`app-port5001.js:1144,1148`).                                                                                  |
| 3   | `BE-03` out-of-pipeline admin routes                   | High     | **Open**            | Practice admin reports/bookmarks, stages mutations, and fortspy routes lack full RBAC/origin/API-key/audit coverage. See §5.                                                       |
| 4   | `BE-04` unhandled pool-connect crash                   | High     | **Open**            | 128 `await pool.connect()` sites; e.g. `admin-roles.js:596` acquires before `try`. Express 4.18.2.                                                                                 |
| 5   | `BE-05` session cache fail-open                        | High     | **Open**            | 60-second provisional allow in `auth.middleware.js:547-561`.                                                                                                                       |
| 6   | `BE-06` audit-log URL PII leak                         | Medium   | **Fixed**           | Audit path/query handling redacts sensitive URL parameters.                                                                                                                        |
| 7   | `BE-07` client-IP XFF spoof                            | Medium   | **Fixed**           | IP extraction now uses the trusted proxy path/allowlist rather than raw XFF.                                                                                                       |
| 8   | `BE-08` CSRF-exempt admin payments                     | High     | **Fixed**           | Relative-path exemption matching tightened; admin payment routes require CSRF.                                                                                                     |
| 9   | `BE-09` Pro Pass camelCase revocation                  | High     | **Fixed**           | `normalizeFields` preserves `isProUser`/camelCase aliases; revocation no longer nulls the flag.                                                                                    |
| 10  | `CLIENT-01` admin MathRenderer DOM XSS                 | High     | **Fixed**           | Sanitization occurs before `dangerouslySetInnerHTML`; KaTeX output is sanitized and the sink is ordered correctly.                                                                 |
| 11  | `CLIENT-02` admin multi-tab session race               | Medium   | **Open**            | Refresh rotation has no cross-tab lock/grace window. See §6.1.                                                                                                                     |
| 12  | `CLIENT-03` admin RBAC privilege escalation            | High     | **Open**            | Backend `PUT /roles/:id` self-edit gap; see **AUTH-02**.                                                                                                                           |
| 13  | `CLIENT-04` admin PDF iframe injection                 | High     | **Open**            | `sandbox="allow-scripts allow-same-origin"` + arbitrary `src`; see **ADMIN-01**.                                                                                                   |
| 14  | `CLIENT-05` profile banner CSS injection               | Medium   | **Open**            | `backgroundImage: url(${user.banner})`; see §6.1.                                                                                                                                  |
| 15  | `CLIENT-06` leaderboard export HTML injection          | Medium   | **Not exploitable** | Unescaped `filename` remains, but all current call sites pass static strings; fix as defense in depth.                                                                             |
| 16  | `CLIENT-07` admin unbounded file upload                | Medium   | **Fixed**           | Client-side size/MIME pre-flight checks added; server magic-byte validation exists.                                                                                                |
| 17  | `CLIENT-08` admin service-worker auto-update reload    | Medium   | **Open**            | `apps/admin-panel/vite.config.js:42` still `registerType: "autoUpdate"`.                                                                                                           |
| 18  | `DB-01` RLS `current_user_id_setting() IS NULL` bypass | Critical | **Fixed**           | Migration `157_remove_rls_is_null_bypass.sql` removes the NULL arm from the affected policies.                                                                                     |
| 19  | `DB-02` RLS dormancy via owner connection              | High     | **Open**            | Runtime falls back to `DATABASE_URL` owner when `DATABASE_APP_URL` is unset. See §5.                                                                                               |
| 20  | `DB-03` PII shadow-encryption zero population          | High     | **Partial**         | `DB_ENCRYPTION_KEY` is now applied to `app.pgcrypto_key` when present, and phone is backfilled; missing key still yields reversible `dev:` and other PII columns remain plaintext. |
| 21  | `INFRA-01` proxy-addr IP spoof                         | High     | **Fixed**           | `proxy-addr` pinned to `^2.0.8` in root overrides/workspace.                                                                                                                       |
| 22  | `INFRA-02` Docker build context/runtime failure        | High     | **Partial**         | Some Dockerfile/module issues addressed, but Compose still builds frontend/admin from app-dir contexts with `workspace:*` deps.                                                    |
| 23  | `INFRA-03` Nginx header shadowing                      | High     | **Fixed**           | Security headers moved to an include used in server and child location blocks.                                                                                                     |
| 24  | `INFRA-04` Nginx real-IP/metrics bypass                | Medium   | **Open**            | No `set_real_ip_from` / `real_ip_header` in `deploy/nginx/nginx.conf`.                                                                                                             |
| 25  | `INFRA-05` `.env` gitignore/pre-commit gaps            | High     | **Fixed**           | `.gitignore` covers `.env*` with allowlisted examples; pre-commit hook and `no-env.yml` workflow block env files.                                                                  |
| 26  | `INFRA-06` follow-redirects header leak                | High     | **Fixed**           | `follow-redirects` pinned to `^1.16.2`.                                                                                                                                            |
| 27  | `INFRA-07` Compose weak credentials                    | High     | **Open**            | Redis has no `--requirepass`; Postgres defaults to `postgres`.                                                                                                                     |
| 28  | `INFRA-08` Compose missing env vars                    | High     | **Open**            | Backend env omits `DB_ENCRYPTION_KEY`, `DATABASE_APP_URL`, Razorpay/SMTP/admin/cookie vars.                                                                                        |
| 29  | `INFRA-09` CI excessive permissions                    | Medium   | **Open**            | No top-level `permissions`; semgrep image unpinned (GitHub Actions are SHA-pinned).                                                                                                |
| 30  | `INFRA-10` backup retention defect                     | Medium   | **Open**            | `*-sun-*` filter never matches; no `umask`.                                                                                                                                        |
| 31  | `INFRA-11` docs admin API key conflict                 | Low      | **Open**            | README still advertises `VITE_ADMIN_API_KEY`.                                                                                                                                      |

**Summary:** 13 Fixed, 2 Partial, 15 Open, 1 Not currently exploitable — 31 total.

---

## 8. Remediation plan

### P0 — Next 72 hours (containment)

| Action                                                                                                                        | Findings                | Exit criteria                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Stop returning access/refresh tokens in browser JSON; remove Web Storage writes in student and admin apps; clear legacy keys  | AUTH-01                 | Login/refresh leaves `localStorage`/`sessionStorage` with no token values; cookies are `HttpOnly`; refresh works same-origin |
| Rotate all sessions/refresh tokens after the storage change                                                                   | AUTH-01                 | Existing refresh tokens are invalid; users re-authenticate                                                                   |
| Block self-role edits and require `roles:*` for role management; enforce permission-subset grants; invalidate cache on update | AUTH-02                 | A `users:edit`-only admin gets 403 on `PUT /roles/:id`; cannot add permissions they do not hold; cannot edit their own role  |
| Rotate any credential that could ever have been exposed (JWT, DB, Razorpay, SMTP, admin API key); verify production env       | Historical leak concern | Rotation records; no old credential works                                                                                    |
| Remove the `dev:` encryption fallback in production; fail startup if `DB_ENCRYPTION_KEY` is missing                           | DB-03                   | Production boot fails closed; stored `*_enc` values decrypt only with the real key                                           |

### P1 — 3 to 14 days

| Action                                                                                                             | Findings           | Exit criteria                                                                                           |
| ------------------------------------------------------------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------------------------- |
| Phone signup: `is_email_verified=false` for caller-supplied email; send verification; never set it on phone update | AUTH-03            | New phone signup with a supplied email has `is_email_verified=false`; verification flow required        |
| Remove authenticated user-state APIs from the SW runtime cache, or key/clear by session; purge on every 401        | SESS-01            | Shared-browser logout/401 cannot show prior user data offline                                           |
| Tighten CSPs: remove `'unsafe-inline'`, add `frame-ancestors`, `form-action`, restrict `connect-src`/`frame-src`   | CSP-01, CSP-02     | Header scanner shows no unsafe-inline; framing and connect targets are allowlisted                      |
| PDF viewer: remove `allow-same-origin`; restrict schemes/hosts; serve PDFs safely                                  | ADMIN-01           | PDF cannot execute scripts in the admin origin                                                          |
| Require `DATABASE_APP_URL` restricted role; force RLS on all tenant tables; startup assertion                      | DB-02              | Runtime `current_user` is not owner; `rolbypassrls=false`; all tenant tables `relforcerowsecurity=true` |
| Backfill all `*_enc` columns; stop plaintext phone/mobile duplication; add key id/rotation                         | DB-03              | PII scan shows no plaintext in shadowed columns; key rotation documented                                |
| Bring practice/stages/fortspy admin routes into the canonical pipeline                                             | BE-03              | Read-only admin gets 403 on every mutation; audit rows exist                                            |
| Add `withClient()`/async wrapper; move all `pool.connect()` inside `try`                                           | BE-04              | Pool-exhaustion test returns 503/500 without process exit                                               |
| Fail closed on missing session rows; remove/lower the 60s provisional window                                       | BE-05              | Deleted session is rejected immediately; metric for provisional accepts is zero                         |
| Require Redis password and strong Postgres password; inject all backend secrets; secret-manager integration        | INFRA-07, INFRA-08 | Compose fails if secrets are missing; Redis rejects unauthenticated `PING`; no default passwords        |

### P2 — 15 to 45 days

| Action                                                                          | Findings  |
| ------------------------------------------------------------------------------- | --------- |
| Cross-tab refresh lock/grace window                                             | CLIENT-02 |
| Banner URL validation and safe rendering                                        | CLIENT-05 |
| Escape export filename and build export DOM safely                              | CLIENT-06 |
| Admin SW `registerType: "prompt"` with in-progress-work deferral                | CLIENT-08 |
| Fix Compose build contexts/workspace packages and add `docker compose build` CI | INFRA-02  |
| Add Nginx `set_real_ip_from`/`real_ip_header` for trusted proxies               | INFRA-04  |
| Least-privilege CI `permissions`, pin actions/images                            | INFRA-09  |
| Backup `umask 077`, encryption, correct retention, restore test                 | INFRA-10  |
| Remove `VITE_ADMIN_API_KEY` docs and add a secret-handling warning              | INFRA-11  |
| Verify `trust proxy` hop count or use trusted CIDRs                             | TRUST-01  |
| Allowlist canonical host in HTTPS redirect                                      | REDIR-01  |
| Publish real `security.txt`; fix apex DNS or canonical URLs                     | INFO-01   |
| Add admin `/api/*` 404/JSON handling                                            | INFO-02   |
| Expose backend build info for future audits                                     | INFO-03   |
| Standardize `frame-ancestors`/XFO                                               | INFO-04   |

### Suggested sequencing rationale

- **AUTH-01 and AUTH-02 first** because they are the shortest paths from a limited compromise (XSS or a low-privilege admin) to persistent admin access.
- **Credential rotation immediately after** the token-storage change, because every previously issued refresh token may be in a copy.
- **DB-02/DB-03 and INFRA-08 together**, because the Compose omissions are the direct cause of the database security gaps; fixing the app code without fixing deployment leaves the production posture unchanged.
- **CSP and SW fixes** are defense-in-depth and can follow the credential fixes, but should not wait for a full redesign.

---

## 9. Retest checklist

Use this list to verify remediation before closing the audit.

### Authentication and session

- [ ] Login with “remember me” on/off: no `trstprep_token`, `trstprep_auth_token`, or `trstprep_refresh_token` in `localStorage` or `sessionStorage`.
- [ ] `document.cookie` cannot read `token`/`refreshToken`; cookies are `HttpOnly`, `Secure`, `SameSite`.
- [ ] Refresh works when the frontend is served from `trstprep.vercel.app` and the API is same-origin proxied.
- [ ] Admin login/refresh does not write either token to `localStorage`.
- [ ] Logout and a forced 401 both clear tokens, React Query caches, and `api-user-state-v2`.

### Authorization

- [ ] Admin with only `users:edit` gets 403 on `GET/PUT/POST/DELETE /api/admin/roles*`.
- [ ] Admin cannot add a permission they do not hold, including granular rows.
- [ ] Admin cannot edit a role assigned to their own account.
- [ ] Read-only admin gets 403 on practice reports, stages mutations, and fortspy admin routes.
- [ ] Role changes invalidate the permission cache immediately; audit rows include actor, target, before/after.

### Data protection

- [ ] Production boot fails if `DB_ENCRYPTION_KEY` is missing or shorter than 16 chars.
- [ ] Runtime DB role is not the table owner and `rolbypassrls=false`.
- [ ] All tenant tables have `relforcerowsecurity=true`.
- [ ] `phone_enc`, `dob_enc`, `location_enc`, `education_enc`, `bio_enc` are populated; no plaintext duplicates.
- [ ] Redis rejects unauthenticated commands; Postgres has no default password.

### Web hardening

- [ ] Frontend/admin CSP has no `script-src 'unsafe-inline'`; `frame-ancestors` and `form-action` present.
- [ ] Admin PDF iframe has no `allow-same-origin`; `src` restricted to allowlisted hosts/schemes.
- [ ] SW does not cache authenticated APIs, or cache is user/session-scoped and purged.
- [ ] Source maps still 403; security.txt returns text/plain; robots/sitemap use a resolvable domain.
- [ ] `trust proxy`/`X-Forwarded-For` cannot be spoofed to change rate-limit identity.

### Delivery

- [ ] `docker compose config` includes all required secrets and no weak defaults.
- [ ] `docker compose build` succeeds from a clean checkout.
- [ ] CI has top-level `permissions: contents: read`; third-party actions/images pinned.
- [ ] Backup script writes `0600` dumps, retention matches, restore test succeeds.

---

## 10. Limitations and evidence gaps

1. **No authenticated testing.** No user, admin, or payment credentials were available. Authorization findings are from source, not from live role-matrix testing.
2. **No production database access.** DB-02/DB-03 conclusions are based on migrations, connection configuration, and environment wiring. The actual production role, `relforcerowsecurity` state, key presence, and backfill counts were not observed.
3. **Backend deployment SHA unknown.** The backend does not expose a version endpoint; live behavior was probed, but the deployed commit could not be pinned.
4. **Admin live bundle re-verified (13 Nov 2026, ~05:35 UTC).** The deployed admin main bundle `index-Cz-WfDmw.js` was fetched and reviewed; its token persistence confirms AUTH-01 (both storage tiers written; sessionStorage→localStorage fallback on read). The admin dependency set was not independently fingerprinted, and AUTH-02 remains source-verified only — no admin credentials were used. If the deployed admin build predates current source, client-side behavior may differ in details, but the backend flaw is present at HEAD.
5. **No Node.js/npm or OS sandbox.** The skill’s `validate-findings.cjs` and `validate-coverage-ledger.cjs` could not be run; `npm audit`, `pnpm audit`, semgrep, and `docker compose config` were unavailable. Dependency conclusions are from lockfile/version review and bundle inspection.
6. **No telemetry/log review.** The audit cannot exclude a past compromise or credential use. Absence of evidence in the public repo is not proof that no credential was ever exposed.
7. **Historical leak claims are stale/contradictory.** `docs/AUDIT.md` claims a two-commit history leak and an open scrub; the current 219-commit history contains no `.env` path and no `M3 Key.txt`. Either the docs are stale or the history was rewritten. Treat past exposure as unconfirmed but rotate anyway.
8. **DNS is time-sensitive.** `trstprep.com` and `www.trstprep.com` were NXDOMAIN at audit time; this may change.
9. **Severity is judgement-based.** No CVSS vector was computed; ratings reflect reachability and blast radius in this deployment.
10. **No exploit development.** The report describes authorization chains and configuration weaknesses, not weaponized payloads.

---

## 11. Addendum — live re-verification (13 Nov 2026, ~05:30–05:45 UTC)

A follow-up pass re-checked the live surfaces after the original audit, specifically to close the “admin bundle not retrievable at final check” evidence gap. No authenticated testing was performed; no writes were made.

1. **Admin main bundle fetched and reviewed.** `https://trstprep-admin.vercel.app/` serves `<script type="module" crossorigin src="/assets/index-Cz-WfDmw.js">` (221,706 bytes). Static review confirms:
   - Token application writes `trstprep_token` and `trstprep_refresh_token` to **both** `sessionStorage` and `localStorage` unconditionally (contrary to the “sessionStorage ONLY” comment).
   - The accessor falls back to `localStorage` when the `sessionStorage` entry is absent, for both `trstprep_token` and `trstprep_refresh_token` (including the legacy `trstprep_auth_token` cleanup path).
   - `withCredentials: true` on the admin API client, plus a storage-event listener that mirrors `trstprep_token` changes across tabs.
2. **Student bundle unchanged.** `index-BRMV2q1k.js` still reads/writes `trstprep_refresh_token` via both tiers; AUTH-01 student path is unchanged.
3. **CSP re-confirmed live.** Frontend: `script-src 'self' 'unsafe-inline' …`, no `frame-ancestors`/`form-action`. Admin: `script-src 'self' 'unsafe-inline'`, `connect-src 'self' https: wss: ws:`, no `frame-ancestors`. Backend (`/api/health`): `frame-ancestors 'self'`.
4. **Session-cache purge re-confirmed live.** The client retains both `caches.keys()` and `caches.delete()` filtered by `api-user-state` (matches §5 SESS-01 remediation expectations; the fatal-401 paths in `AuthProvider.jsx` still need the purge per the table above).
5. **Source maps:** both hosts return 403. `/api/current-affairs` returns 500 (unrelated defect, public endpoint).
6. **AUTH-02 is not re-verified live.** No admin credentials were available; the backend flaw remains source-confirmed at HEAD `def6582…` only.

---

## Appendix A — Key evidence map

| Area                      | File / artifact                                               | Lines / notes                                                                                      |
| ------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Student token persistence | `apps/frontend/src/shared/providers/authSession.js`           | `125-162` write/remove; `142-154` localStorage vs sessionStorage                                   |
| Student login default     | `apps/frontend/src/features/auth/Login.jsx`                   | `59` `rememberMe` defaults true                                                                    |
| Admin token persistence   | `apps/admin-panel/src/shared/providers/authSession.js`        | `52-56` comment; `66-71` writes both tiers                                                         |
| Backend token responses   | `apps/backend/src/modules/auth/auth.controller.js`            | `462-463`, `714-715`, `933-934`, `1271-1273`                                                       |
| Backend cookie set        | same                                                          | `438`, `670`, `910`, `1253`, `2615`                                                                |
| Admin pipeline            | `apps/backend/src/api/routes/admin.js`                        | `68-76` pipeline; `104` mounts roles                                                               |
| Role resource mapping     | `apps/backend/src/middleware/admin-permission.middleware.js`  | `12` roles→users; `104-120` default tier                                                           |
| Role update               | `apps/backend/src/api/routes/admin-roles.js`                  | `289-444`; `341-379` wildcard guard; `114-147` resolve                                             |
| Self-assign guard         | same                                                          | `587-592` (assign only)                                                                            |
| Cache invalidation        | same                                                          | `672`, `718` (not PUT)                                                                             |
| Phone email verified      | `apps/backend/src/api/routes/phoneAuth.js`                    | `291-330`, `366`, `652`                                                                            |
| SW user-state cache       | `apps/frontend/vite.config.js`                                | `255-265`                                                                                          |
| SW purge                  | `apps/frontend/src/shared/providers/AuthProvider.jsx`         | `113-185`, `220`, `253`, `285`, `295`, `317`, `647`                                                |
| Frontend CSP              | `apps/frontend/vercel.json`                                   | `36`                                                                                               |
| Admin CSP                 | `apps/admin-panel/vercel.json`                                | `22`                                                                                               |
| PDF iframe                | `apps/admin-panel/src/shared/components/common/PDFViewer.jsx` | `137-142`                                                                                          |
| RLS removal               | `.../migrations/157_remove_rls_is_null_bypass.sql`            | Whole file                                                                                         |
| Force RLS/backfill        | `.../migrations/162_force_rls_and_backfill_pii.sql`           | `1-30`                                                                                             |
| Runtime DB URL            | `apps/backend/config/database-replicas.js`                    | `44-51`, `164-181`, `337-339`                                                                      |
| PII crypto                | `apps/backend/src/shared/utils/piiCrypto.js`                  | `15-53`                                                                                            |
| User PII writes           | `apps/backend/src/modules/users/user.routes.js`               | `395-399`                                                                                          |
| Out-of-pipeline routes    | `apps/backend/src/api/routes/practice.js`                     | `2816`, `2873`, `2915`                                                                             |
| Stages mutations          | `apps/backend/src/api/routes/stages.js`                       | `13-19`, `324-869`                                                                                 |
| Fortspy mount             | `apps/backend/src/app-port5001.js`                            | `1168`                                                                                             |
| Trust proxy               | `apps/backend/src/app-port5001.js`                            | `276`                                                                                              |
| HTTPS redirect            | same                                                          | `353`                                                                                              |
| Pool connect example      | `apps/backend/src/api/routes/admin-roles.js`                  | `596`                                                                                              |
| Session fail-open         | `apps/backend/src/middleware/auth.middleware.js`              | `547-561`                                                                                          |
| Redis/Postgres defaults   | `docker-compose.yml`                                          | `259`, `270`                                                                                       |
| Backend env subset        | `docker-compose.yml`                                          | `38-50`, `91-99`, `143-151`                                                                        |
| Backup retention          | `deploy/backup-db.sh`                                         | `57`                                                                                               |
| Admin SW                  | `apps/admin-panel/vite.config.js`                             | `42`                                                                                               |
| Frontend SW               | `apps/frontend/vite.config.js`                                | `134`                                                                                              |
| Banner CSS                | `apps/frontend/src/pages/dashboard/profile/ProfileHeader.jsx` | `52`, `76`                                                                                         |
| Leaderboard export        | `apps/frontend/src/pages/tests/Leaderboard.jsx`               | `548`, `568`, `600`                                                                                |
| Live student bundle       | `.../tmp/opencode/deep/index-BRMV2q1k.js`                     | Contains `trstprep_refresh_token` storage reads/writes; re-verified unchanged 13 Nov 2026          |
| Live admin bundle         | `.../tmp/opencode/admin.html`, `.../tmp/opencode/admin.js`    | `index-Cz-WfDmw.js`; unconditional dual-tier token writes and sessionStorage→localStorage fallback |

## Appendix B — Live probe summary

| Probe                                                            | Result                                                                                                            |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `GET https://trstprep.vercel.app/`                               | 200 HTML, CSP + HSTS + XFO SAMEORIGIN                                                                             |
| `GET https://trstprep.vercel.app/api/health`                     | 200 JSON (same-origin proxy to backend)                                                                           |
| `GET https://trstprep.vercel.app/api/auth/me`                    | 401 JSON, `Cache-Control: no-store`                                                                               |
| `GET https://trstprep.vercel.app/assets/index-BRMV2q1k.js.map`   | 403                                                                                                               |
| `GET https://trstprep.vercel.app/robots.txt`                     | 200 text/plain; `Sitemap: https://trstprep.com/sitemap.xml`                                                       |
| `GET https://trstprep.vercel.app/sitemap.xml`                    | 200 application/xml                                                                                               |
| `GET https://trstprep.vercel.app/.well-known/security.txt`       | 200 text/html (SPA fallback)                                                                                      |
| `GET https://trstprep-admin.vercel.app/`                         | 200 HTML, CSP + XFO DENY + `X-Robots-Tag: noindex`; main bundle `index-Cz-WfDmw.js`                               |
| `GET https://trstprep-admin.vercel.app/assets/index-Cz-WfDmw.js` | 200 application/javascript; contains unconditional dual-tier writes for `trstprep_token`/`trstprep_refresh_token` |
| `GET https://trstprep-admin.vercel.app/api/health`               | 200 text/html (SPA fallback)                                                                                      |
| `GET https://trstprep-admin.vercel.app/api/auth/me`              | 200 text/html (SPA fallback)                                                                                      |
| `GET https://trstprep-v-1.onrender.com/api/health`               | 200 JSON `{status:"ok",...}`                                                                                      |
| `GET https://trstprep-v-1.onrender.com/api/auth/me`              | 401 JSON, `no-store`                                                                                              |
| `GET https://trstprep-v-1.onrender.com/api/admin/stats`          | 403 JSON                                                                                                          |
| `GET https://trstprep-v-1.onrender.com/api/status`               | 404 JSON                                                                                                          |
| `GET https://trstprep-v-1.onrender.com/api/docs`                 | 404 JSON                                                                                                          |
| CORS `Origin: https://evil.example` on `/api/auth/me`            | 403, no ACAO                                                                                                      |
| CORS allowed origin on `/api/auth/me`                            | 401 + `ACAO: https://trstprep.vercel.app` + credentials                                                           |
| `GET https://trstprep.com/`                                      | DNS NXDOMAIN                                                                                                      |
| `GET https://www.trstprep.com/`                                  | DNS NXDOMAIN                                                                                                      |

## Appendix C — Audit artifacts

- Source clone: `/data/user/0/oc.app/files/tmp/opencode/trstprep-src` (HEAD `def6582…`, 219 commits, blob-filtered history).
- Live student assets: `/data/user/0/oc.app/files/tmp/opencode/deep/` (`index-BRMV2q1k.js`, `ui-cG9x0m8n.js`, `index-BTILLuFJ.css`, service workers).
- Earlier live assets: `/data/user/0/oc.app/files/tmp/opencode/trstprep-assets/`.
- Live admin assets (re-verification, 13 Nov 2026): `/data/user/0/oc.app/files/tmp/opencode/admin.html`, `/data/user/0/oc.app/files/tmp/opencode/admin.js` (`index-Cz-WfDmw.js`).
- Skill: `~/.config/opencode/skills/security-audit/` (Cloudflare security-audit skill, guidance mode).
- This report: `/data/user/0/oc.app/files/home/TRSTPREP_SECURITY_AUDIT_2026-11-13.md`.

No source repository files were modified, committed, or pushed during this audit.

---

_End of report._
