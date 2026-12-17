# PS 26248: Phase 8 Comprehensive Security Audit & Hardening Report

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Classification:** RESTRICTED // DSSC SECURITY ENGINEERING  
**Audit Date:** 2026-12-07

---

## 1. Security Audit Scope

Full security review and hardening performed across:
1. Authentication & session credential lifecycle (`apps/sim-server/src/auth/*`, `routes/auth.ts`)
2. Role-Based Access Control (RBAC) across `WHITE_CELL_DIRECTOR`, `HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`, `MARITIME_OFFICER`, `CYBER_EW_SPECIALIST`, `OBSERVER`, and `ADMIN`
3. WebSocket transport (`apps/sim-server/src/ws.ts`)
4. Fastify HTTP API layer (`apps/sim-server/src/app.ts`, `routes/*.ts`)
5. SQLite persistence, backup files, logs, and AAR dossier exports (`db.ts`, `logger.ts`, `backup_manager.ts`, `routes/aar.ts`)
6. Frontend authentication & role presentation (`apps/web/src/context/SimulationContext.tsx`, `Header.tsx`, `LoginModal.tsx`, `AdminOpsModal.tsx`)

---

## 2. Vulnerabilities Discovered & Remediated

| ID | Severity | Component | Vulnerability Before Phase 8 | Hardening Implemented | Verification Test |
| :--- | :---: | :--- | :--- | :--- | :--- |
| **SEC-01** | **CRITICAL** | `auth/service.ts`, `db.ts` | Password check skipped if `password` omitted; seed users initialized with non-scrypt dummy hex `defaultHash`. | `authenticateUser()` requires non-empty password and verifies salted `scryptSync` digest via `crypto.timingSafeEqual`. `seedDefaultUsers()` provisions real per-user scrypt hashes and auto-upgrades legacy dummy hashes. | `rooms.test.ts`, `security_audit.test.ts:1` |
| **SEC-02** | **CRITICAL** | `ws.ts`, `SimulationContext.tsx` | WebSocket defaulted unauthenticated connections to `usr-white-cell` (`WHITE_CELL_DIRECTOR`) and allowed cross-room joins without membership checks; URL `?token=` leaked credentials in logs/proxies. | Eliminated default user fallback; requires Bearer/header token or `{ type: 'AUTH', token }` initial message within 5s (closes `4001`); verifies room membership (`4003` cross-room block); re-checks token expiration/revocation on every message. | `security_audit.test.ts:7` |
| **SEC-03** | **CRITICAL** | `routes/*.ts`, `auth/middleware.ts`, `Header.tsx` | Missing `requireAuth` on session/decision/diagnosis/probe/replay/AAR endpoints; trusted `x-user-role` header & `body.role`; allowed trainee role switching in UI. | Every private endpoint invokes `requireAuth()` + `resolveSessionAccess()` + `checkPermission()`; client role headers ignored; removed frontend `x-user-role` and live role switcher dropdown. | `security_audit.test.ts:3-5` |
| **SEC-04** | **HIGH** | `auth/service.ts`, `logger.ts`, `auth/middleware.ts` | Bearer tokens stored in plaintext in `auth_tokens`; raw token logged during revocation; `?token=` query params logged in `MISSING_AUTH_TOKEN`. | Tokens hashed via SHA-256 (`hashToken`) before DB storage/lookup/revocation; `logger.ts` recursively redacts sensitive keys and strips `?token=`/`Bearer ` from log strings. Removed `?token=` HTTP query token support. | `security_audit.test.ts:2` |
| **SEC-05** | **HIGH** | `aar_analytics.ts`, `routes/probes.ts`, `routes/replay.ts` | `OBSERVER` treated as instructor in AAR; decision reconstruction exposed snapshots; probes returned `allScheduledProbes` / `groundTruthSummary`; replay allowed cross-perspective seeking & `injectAtTick` leakage. | Excluded `OBSERVER` from `isInstructor()`; enforced `includeGroundTruth` redaction; blocked trainee cross-perspective replay (`403`); removed `allScheduledProbes` from trainee responses; shielded `OBSERVER` from trainee radio messages. | `security_audit.test.ts:4-5` |
| **SEC-06** | **MEDIUM** | `routes/aar.ts`, `backup_manager.ts`, `app.ts` | Print HTML vulnerable to stored XSS; CSV vulnerable to formula injection (`=`, `+`, `-`, `@`); backup filename routes needed path traversal hardening; default CORS allowed `*`. | Added `escapeHtml` & `escapeCsv` formula neutralizing; restricted backup filenames to `/^ps26248-backup-[A-Za-z0-9_-]+\.db$/` + resolved path prefix validation; configured LAN/localhost/allowlisted CORS; added CSP, `X-Frame-Options: DENY`, `nosniff`, `Cache-Control: no-store`, and safe stackless 500 error handler. | `security_audit.test.ts:6`, `deployment.test.ts` |
| **SEC-07** | **MEDIUM** | `routes/scenarios.ts`, `scenario_manager.ts` | Scenario archive/restore/delete/publish lacked server-side RBAC enforcement. | Enforced `MANAGE_SCENARIOS` permission in both `routes/scenarios.ts` and `scenario_manager.ts`. | `scenarios.test.ts`, `security_audit.test.ts:3` |

---

## 3. Role-Based Access Control Matrix (Verified Server-Side)

| Operation / Resource | `WHITE_CELL_DIRECTOR` (`INSTRUCTOR`) | `HQ_COMMANDER` / `LAND_COMMANDER` / `AIR_CONTROLLER` / Other Trainee | `OBSERVER` | `ADMIN` |
| :--- | :---: | :---: | :---: | :---: |
| Sign In / Logout / Own Profile | Allow | Allow | Allow | Allow |
| Create / Close Room, Assign Roles | Allow | **403** | **403** | Allow |
| Start / Pause / Step / Speed / Injects | Allow | **403** | **403** | Allow (`ADMIN` sim ctrl; injects Instructor-only) |
| Author / Publish / Delete Scenarios | Allow | **403** | **403** | Allow |
| Submit Orders, Comms, Diagnosis, SAGAT | **403** | Allow (Room Member) | **403** | Allow (only if assigned tactical role) |
| View Live/Replay Ground Truth | Allow | **403** | **403** | Allowed only if White Cell Director context |
| Replay Other Officer Perspectives | Allow | **403** | **403** | Allow if Instructor |
| View Individual AAR Report | Any role | Own role only (**403** other) | **403** | Any role |
| Create/Edit/Delete AAR Annotations | Allow | **403** | **403** | Allow |
| View Admin Ops Dashboard & Audit Logs | **403** | **403** | **403** | **Allow ONLY** |
| Create / Verify / Restore / Delete DB Backups | **403** | **403** | **403** | **Allow ONLY** |

---

## 4. Rate Limiting & HTTP Security Headers

- **Rate Limiters (`apps/sim-server/src/auth/crypto.ts`):**
  - `loginRateLimiter`: 5 attempts per 60s window (`maxKeys = 5000` LRU-bounded).
  - `joinRateLimiter`: 10 room-join attempts per 60s window.
  - `apiWriteRateLimiter`: bounded sliding window for write mutations.
  - `adminActionRateLimiter`: bounded sliding window for admin backup/restore triggers.
  - `wsMessageRateLimiter` (`src/ws.ts`): 60 messages per 10s per WebSocket client; 64 KB `maxPayload`.
- **Security Headers (`apps/sim-server/src/app.ts`):**
  - `Content-Security-Policy`: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none';`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: no-referrer`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=()`
  - `Cross-Origin-Opener-Policy: same-origin`
  - `Cache-Control: no-store` on all `/api/*` endpoints.

---

## 5. Data Protection Verification

- Passwords stored only as salted 64-byte `scryptSync` hashes (`hashPassword`), verified with `timingSafeEqual`.
- Bearer authentication tokens (`generateToken`, 256-bit random) are SHA-256 digested via `hashToken()` before SQLite persistence in `auth_tokens`; `tests/security_audit.test.ts` confirms plaintext tokens never appear in `auth_tokens`, `audit_logs`, or `logger.getRecentLogs()`.
- Error handler (`app.ts`) strips stack traces on HTTP `500` responses, returning only a safe correlation UUID (`correlationId`).
- Backups are stored exclusively inside configured `BACKUP_DIR` (`./data/backups`), verified via SHA-256 + SQLite `PRAGMA integrity_check`, and never expose raw bearer tokens in logs.
