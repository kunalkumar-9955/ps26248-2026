# PS 26248: Security Verification Report

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Scope:** End-to-end verification of authentication, RBAC across all defined roles, WebSocket boundary controls, API input/header/rate-limit safety, and sensitive data handling.

---

## 1. Authentication & Credential Protection

- **Password Storage:** `apps/sim-server/src/auth/crypto.ts` stores only per-user random salted `scryptSync` 64-byte digests verified via `crypto.timingSafeEqual` (verified empty/wrong passwords rejected `401`). Production bundle `apps/web/dist/` strips default passcode hints and quick-login roster controls (`import.meta.env.PROD`).
- **Token Security:** 256-bit bearer tokens (`generateToken`) are hashed via SHA-256 (`hashToken`) before SQLite storage in `auth_tokens`. `tests/security_audit.test.ts` confirms plaintext bearer tokens never appear in `auth_tokens`, `audit_logs`, or `logger.getRecentLogs()`. Tokens in URL query parameters (`?token=`) are explicitly rejected on both HTTP (`middleware.ts`) and WebSocket (`ws.ts:154` closes `4001`).
- **Session Expiration & Revocation:** Expired tokens or `/api/auth/logout` deletions immediately fail both HTTP requests (`401`) and live WebSocket messages (`ws.ts:452` checks token validity on every message, emitting `SESSION_EXPIRED` and closing `4001`). Frontend `authFetch` (`SimulationContext.tsx:312`) clears local tokens and queued actions on `401`.
- **Untrusted Client Headers:** Client-supplied `x-user-role` and request body `role` overrides are ignored on server routes; role resolution runs strictly server-side from database records (`resolveSessionAccess()`).

---

## 2. Server-Side RBAC & Data Isolation Verified Across All Roles

Checked roles in `packages/schema/src/enums.ts` and `apps/sim-server/src/auth/permissions.ts` across REST + WebSocket (`security_audit.test.ts`, `phase13_governance.test.ts`, `phase14_acceptance_e2e.test.ts`, `master_audit_verification.test.ts`):
- **`WHITE_CELL_DIRECTOR` (`INSTRUCTOR`):** Authorized for room creation, role assignment, simulation control (`start`/`pause`/`step`/`speed`/`inject`), ground truth view, cross-role replay, AAR annotations, and adaptive engine overrides; blocked (`403`) from trainee tactical order submission and `ADMIN`-only system/backup/audit routes.
- **Trainee Roles (`HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`, `MARITIME_OFFICER`, `CYBER_EW_SPECIALIST`):** Restricted strictly to rooms where they hold membership; see only own belief state + radio messages addressed to them or `ALL`; blocked (`403`) from ground truth, peer perspectives in `/api/replay/:id/state`, `allScheduledProbes`, director injects, other players' individual AARs, and admin controls.
- **`OBSERVER`:** Read-only session monitor when member of room; blocked (`403`) from trainee tactical write mutations (decisions, comms, EMCON changes, diagnoses, probes), blocked from receiving private trainee radio traffic, and receives read-only UI (`noWhiteCell: true`, `noSendBtn: true` verified live in Edge).
- **`ADMIN` (Least Privilege Separation):** Exclusive access to `/api/admin/*` (users, health/capacity, backups/restore, retention policies/holds, tamper-evident audit logs); blocked (`403`) from non-member tactical room actions (`/api/decisions`, `/api/diagnoses`, `/api/probes`, `/api/messages`, `/api/aar`).

---

## 3. WebSocket & API Security Controls

- **WebSocket (`apps/sim-server/src/ws.ts`):** Requires `AUTH` within `5s` (`4001`), checks room membership (`4003` cross-room block), verifies session participation, replaces stale same-user reconnect sockets cleanly (`4009`), limits payloads (`> 65536` bytes rejected), rate-limits traffic (`60` frames / `10s`), and rejects invalid JSON/types (`BAD_MESSAGE` / `UNKNOWN_MESSAGE`).
- **API Hardening (`apps/sim-server/src/app.ts` + routes):**
  - CORS restricted cleanly (allowlisted LAN/localhost origins; `PATCH` added explicitly to allowed methods).
  - Security response headers set on responses (`CSP`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin`, `Cache-Control: no-store` on `/api/*`).
  - Rate limiters (`crypto.ts`, LRU-bounded `maxKeys = 5000` in RAM): `loginRateLimiter` (`5/60s`), `joinRateLimiter` (`10/60s`), `roomCreateRateLimiter`, `apiWriteRateLimiter`, `adminActionRateLimiter`, `replayRateLimiter`, `exportRateLimiter`.
  - Backup filenames strictly validated via regex + resolved `BACKUP_DIR` prefix containment (`path traversal` blocked); parameterized SQLite prepared statements across routes prevent SQL injection; `escapeHtml` & `escapeCsv` neutralize stored XSS and CSV formula injection (`=`, `+`, `-`, `@`); error handler suppresses stack traces (`500` returns safe `correlationId`).
- **Tamper-Evident Audit Log (`audit_hash.ts` + `audit_service.ts`):** `PUT`/`PATCH`/`DELETE` against `/api/admin/audit` blocked (`403`); SHA-256 hash chain + monotonic `seq_num` verifies continuity across restarts and exports (`exportDigestSha256`).

---

## 4. Security Verification Evidence & Limitations

- **Verified Automated Checks:**
  - `apps/sim-server/tests/security_audit.test.ts`: **7 / 7 passed**.
  - `apps/sim-server/tests/phase13_governance.test.ts`: **8 / 8 passed**.
  - `apps/sim-server/tests/phase14_acceptance_e2e.test.ts`: Test 2 (**15-vector security regression suite**) passed (`0` failures).
  - `apps/sim-server/tests/master_audit_verification.test.ts`: Verified `ADMIN` `GET /api/messages` block (`403`), `OBSERVER` isolation (`403`), WS cross-room/expired-session termination (`4001`/`4003`).
- **Honest Qualifications / Non-Claims:**
  1. Verification reflects internal automated/manual engineering tests only — **no independent external penetration test or formal MoD compliance accreditation has been performed**.
  2. SQLite audit log chain detects tampering/deletion via application verify checks, **not OS root disk write protection** — off-host WORM archival of `/api/admin/audit/export` bundles is required against local root access.
  3. In-memory rate limiters reset on server process restart.
