# PS 26248: Phase 14 Security Acceptance Report

**Project:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Date:** 2026-12-08  
**Verification Suites:** `apps/sim-server/tests/phase14_acceptance_e2e.test.ts` (Test 2: 15-Vector Security Regression Suite), `apps/sim-server/tests/security_audit.test.ts` (7 tests), `apps/sim-server/tests/phase13_governance.test.ts` (8 tests), `apps/web/tests/phase14_ui_acceptance.test.tsx`

---

## 1. Executive Summary & Scope Disclosure

During Phase 14, an adversarial code audit across API routes and UI guards caught a **least-privilege separation gap (`P14-DEF-01`)** where non-instructor `ADMIN` accounts were still permitted by `access.isAdmin` checks in `routes/diagnoses.ts`, `routes/decisions.ts`, and missing member checks in `routes/probes.ts`, and surfaced UI instructor controls in `RoomLobbyModal.tsx` and `BriefingModal.tsx`. Those defects were fixed cleanly, rebuilt, and verified via an automated **15-vector security acceptance regression suite**.

> [!NOTE]
> Automated security regression suites test the implemented controls inside Fastify, WebSocket, SQLite, and React codebases. They do **not** constitute an external red-team penetration test or official institutional accreditation (e.g., ISO-27001 / MoD ATO).

---

## 2. Verified 15-Vector Security Acceptance Matrix

| Vector # | Security Threat / Control Tested | Observed Expected Outcome | Evidence |
| :---: | :--- | :--- | :--- |
| **1** | Unauthenticated API access (`/api/rooms`, `/api/admin/overview`, `/api/aar/:id`, `/api/training/curriculums`, `/api/scenarios`) | All rejected with `401 Unauthorized` | `phase14_acceptance_e2e.test.ts` (Test 2.1) |
| **2** | Unauthorized instructor control actions by trainee (`POST /api/sessions/:id/inject`, `PUT /api/adaptive/:id/config`) | Rejected with `403 Forbidden` | `phase14_acceptance_e2e.test.ts` (Test 2.2) |
| **3** | Privilege escalation (`PATCH /api/auth/me/profile` attempting `systemRole: 'ADMIN'`) | Rejected with `403 Forbidden` | `phase14_acceptance_e2e.test.ts` (Test 2.3) |
| **4** | Cross-room unauthorized access (`GET /api/decisions/:sessionId` by non-member outsider trainee) | Rejected with `403 Forbidden` | `phase14_acceptance_e2e.test.ts` (Test 2.4) |
| **5–6** | Replay ground-truth & cross-perspective leakage (`GET /api/replay/:id/events`, `?role=WHITE_CELL_DIRECTOR` by trainee) | Rejected with `403 Forbidden`; UI `ReplayTimelineBar` hides peer perspectives for trainees (`P14-DEF-02`) | `phase14_acceptance_e2e.test.ts` (Test 2.5–6), `phase14_ui_acceptance.test.tsx` (Test 1) |
| **7** | Least-privilege separation (`ADMIN` non-member querying `/api/decisions/:id`, `/api/diagnoses/:id`, `/api/probes/:id`, `/api/aar/:id`, `/csv`, `/json`) | All rejected cleanly with `403 Forbidden` + audited `PERMISSION_DENIED` (`P14-DEF-01` fix) | `phase14_acceptance_e2e.test.ts` (Tests 1 & 2.7) |
| **8** | Unauthorized export routes (`/api/admin/audit/export` by Instructor; `/api/training/history/export?userId=...` targeting peer officer) | Both rejected cleanly with `403 Forbidden` | `phase14_acceptance_e2e.test.ts` (Test 2.8) |
| **9** | WebSocket `?token=` URL query-string token rejection (prevents token leakage into proxies/logs) | Connection immediately closed with `4001` | `phase14_acceptance_e2e.test.ts` (Test 2.9) |
| **10** | Forged client authority headers (`x-role: WHITE_CELL_DIRECTOR`, `x-system-role: INSTRUCTOR`, `x-user-id: usr-dir`) | Completely ignored; server derives role solely from verified token + `room_members` -> `403` | `phase14_acceptance_e2e.test.ts` (Test 2.10) |
| **11** | Expired bearer token rejection (`auth_tokens.expires_at` past timestamp) | Rejected cleanly with `401 Unauthorized` | `phase14_acceptance_e2e.test.ts` (Test 2.11) |
| **12** | Malformed JSON body & invalid curriculum payload validation | Returns `400 Bad Request` without stack trace leakage | `phase14_acceptance_e2e.test.ts` (Test 2.12) |
| **13** | Security headers (`X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy` blocking inline external origins) | Present on HTTP responses | `phase14_acceptance_e2e.test.ts` (Test 2.13) |
| **14** | Audit append-only immutability (`PUT / PATCH / DELETE /api/admin/audit/:id`) & secret/password scrubbing | Mutation requests rejected cleanly with `403`; failed login / user-creation audit details redact raw passwords (`sanitizeLogData`) | `phase14_acceptance_e2e.test.ts` (Test 2.14) |
| **15** | Burst rate-limit abuse protection (`POST /api/auth/login` flood) | Throttled cleanly with `429 Too Many Requests` (reset via isolated `clearLimiters()` after check) | `phase14_acceptance_e2e.test.ts` (Test 2.15) |

---

## 3. Residual Security Boundaries

1. **OS / Root Host Compromise of Local SQLite File:** Hash chaining (`audit_hash.ts`) detects row corruption, deletion, or reordering at application/verification time, but physical/OS root operators must archive signed audit digests (`GET /api/admin/audit/export`) offline to external write-once storage to detect full `.db` file replacement.
2. **In-Memory Rate Limiter Lifetime:** Fixed/sliding window rate limiters (`apps/sim-server/src/auth/crypto.ts`) run in-process RAM and reset across server restarts.
3. **Default Seed Password Rotation & Transport Encryption:** Field deployment must override `DSSC_DEFAULT_USER_PASSWORD` and terminate TLS at a local institutional reverse proxy.
4. **Live Browser Penetration / Interactive CSP Verification:** Chrome DevTools interactive session execution remains `Not verified` (`DevToolsActivePort` unavailable on build host).
