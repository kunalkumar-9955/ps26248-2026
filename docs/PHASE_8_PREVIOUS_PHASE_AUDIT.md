# PS 26248: Phase 8 Previous-Phase Revalidation & Defect Remediation Audit

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Institution:** Ministry of Defence / Defence Services Staff College (DSSC), Wellington  
**Audit Date:** 2026-12-07  
**Auditor:** Antigravity Production Hardening & QA Audit

---

## 1. Revalidation Scope & Methodology

Per Phase 8 Section 1 mandatory revalidation rules, all deliverables from Phases 3–7 were inspected directly against live source code, database schemas, REST APIs, WebSocket handlers, frontend components, and executable test suites rather than relying on prior phase status documents.

Phases audited:
- **Phase 3:** Event Persistence, Snapshots and Replay
- **Phase 4:** Multiplayer Lobby, Room Management and Role Security
- **Phase 5:** Full Scenario Builder and Scenario Library
- **Phase 6:** Full System Integration and End-to-End Verification
- **Phase 7:** Advanced AAR Analytics and Report Validation

> [!IMPORTANT]
> Contrary to prior Phase 6/7 audit documents that claimed 100% completion, direct source inspection uncovered **multiple critical security vulnerabilities, functional bugs, fabricated UI fallbacks, air-gap violations, and a standalone runtime packaging blocker**. All identified defects were fixed cleanly prior to finalizing Phase 8 deliverables.

---

## 2. Phase-by-Phase Requirement Traceability & Findings

### Phase 3: Event Persistence, Snapshots and Replay

| Requirement | Source-Code Evidence | Baseline Status Before Phase 8 Fix | Phase 8 Remediation & Current Status | Test / Browser Evidence |
| :--- | :--- | :--- | :--- | :--- |
| Deterministic snapshot & PRNG persistence | `packages/engine/src/rng.ts`, `engine.ts` (`exportSerializableSnapshot`, `restoreFromSerializableSnapshot`) | **DEFECTIVE**: `rngState`, `pendingDeliveries`, `triggeredInjectIds`, and `degradationProfile` were not preserved across snapshot serialization, causing divergence on restore/seek. | **FIXED & VERIFIED**: Added `SeededRNG.setState()` and included `rngState`, `pendingDeliveries`, `triggeredInjectIds`, `degradationProfile` in snapshot serialization/restore. | `packages/engine/tests/engine.test.ts`, `apps/sim-server/tests/replay.test.ts` (9/9) |
| Server restart recovery | `apps/sim-server/src/session_manager.ts` (`restoreSessionsFromDb`, `stopAllTimers`) | **DEFECTIVE**: Restored sessions started from tick 0 instead of nearest `session_snapshots` row; active inject timers were not safely tracked. | **FIXED & VERIFIED**: Rehydrates from nearest snapshot <= `current_tick`, replays delta ticks safely, marks crashed `RUNNING` sessions as `PAUSED` cleanly. | `tests/deployment.test.ts`, `tests/performance.test.ts` |
| Replay ground-truth & perspective security | `apps/sim-server/src/replay_manager.ts` (`seekToTick`, `getReplayMetadata`), `src/routes/replay.ts` | **INSECURE / BROKEN**: `seekToTick` did not block cross-perspective seeking by trainees, exposed `injectAtTick` / other roles' markers, and omitted `commLinks` on `WHITE_CELL_DIRECTOR` responses. | **FIXED & VERIFIED**: Strict `resolveSessionAccess` + server-enforced perspective checks (`403` for non-directors requesting `WHITE_CELL_DIRECTOR` or another trainee role); `injectAtTick` set `null` for non-directors; `ReplayTimelineBar.tsx` passes `newRole` to `seekReplay`. | `tests/security_audit.test.ts`, `tests/replay.test.ts` (HTTP/WS verified; live Chrome blocked—see Section 4) |

### Phase 4: Multiplayer Lobby, Room Management and Role Security

| Requirement | Source-Code Evidence | Baseline Status Before Phase 8 Fix | Phase 8 Remediation & Current Status | Test / Browser Evidence |
| :--- | :--- | :--- | :--- | :--- |
| Password & token authentication | `apps/sim-server/src/auth/service.ts`, `crypto.ts`, `db.ts` | **CRITICAL SECURITY FLAW**: `authenticateUser()` skipped password check when `password` omitted; `db.ts` seeded fake non-scrypt `defaultHash`; `auth_tokens` stored plaintext tokens; `revokeToken` logged raw token in `audit_logs`; frontend auto-logged in without passwords (`SimulationContext.tsx`, `Header.tsx`). | **FIXED & VERIFIED**: Password verified via per-user salted `scryptSync` (`crypto.timingSafeEqual`); tokens SHA-256 hashed before DB storage/lookup; raw tokens/passwords redacted from audit & structured logs; `LoginModal.tsx` enforces password gate; `/api/auth/logout` revokes active token. | `tests/rooms.test.ts` (16/16), `tests/security_audit.test.ts`, `tests/deployment.test.ts` |
| Client role header spoofing protection | `apps/sim-server/src/auth/middleware.ts`, `routes/*.ts`, `apps/web/src/components/Header.tsx` | **CRITICAL SECURITY FLAW**: UI sent `x-user-role` and allowed any trainee to pick `WHITE_CELL_DIRECTOR` from Header dropdown; several routes skipped `requireAuth` or trusted `body.role`/`query.role`. | **FIXED & VERIFIED**: All private routes require `requireAuth` + server-side `resolveSessionAccess()` + `checkPermission()`; removed `x-user-role` header & live role-spoof dropdown in `Header.tsx`. | `tests/security_audit.test.ts` |
| WebSocket authentication & isolation | `apps/sim-server/src/ws.ts`, `apps/web/src/context/SimulationContext.tsx` | **CRITICAL SECURITY FLAW**: `ws.ts` fell back to unauthenticated `usr-white-cell` (`WHITE_CELL_DIRECTOR`) and allowed joining arbitrary rooms without membership checks; client passed `?token=` in WS URL. | **FIXED & VERIFIED**: Unauthenticated connections blocked/timed out (`4001`); cross-room attempts closed (`4003`); initial `{ type: 'AUTH', token }` handshake avoids URL query tokens; every incoming WS command re-verifies token expiry/revocation & RBAC; `OBSERVER` excluded from trainee radio broadcasts. | `tests/security_audit.test.ts`, `tests/performance.test.ts`, `tests/deployment.test.ts` |
| Room title resolution & presence | `apps/sim-server/src/room_manager.ts` (`getRoom`, `getActivePresenceSummary`) | **INCOMPLETE**: `getRoom()` hardcoded 3 scenario IDs instead of looking up `scenarioManager`. | **FIXED & VERIFIED**: Resolves via `scenarioManager.getScenario()` across all built-in & custom scenarios. | `tests/rooms.test.ts`, `tests/deployment.test.ts` |

### Phase 5: Full Scenario Builder and Scenario Library

| Requirement | Source-Code Evidence | Baseline Status Before Phase 8 Fix | Phase 8 Remediation & Current Status | Test / Browser Evidence |
| :--- | :--- | :--- | :--- | :--- |
| Built-in entity assignments & scenario mutability | `packages/engine/src/engine.ts` (`inferRoleForEntity`), `packages/engine/src/detection.ts` | **BROKEN**: Built-in scenarios lacked `assignedPlayerId` resulting in empty trainee belief tracks; constructor mutated singleton `BUILT_IN_SCENARIOS` `inject.triggered`; `ScenarioEditorModal` saved `accuracyPct: 85/90` instead of `0..1` normalized probability. | **FIXED & VERIFIED**: Deep-cloned scenario in `SimulationEngine` constructor; added `inferRoleForEntity()` fallback; normalized `accuracyPct` in `detection.ts` and `ScenarioEditorModal.tsx` (`0.85`/`0.9`). | `packages/engine/tests/engine.test.ts`, `apps/sim-server/tests/scenarios.test.ts` (14/14) |
| Scenario editor draft/publish workflow | `apps/web/src/components/ScenarioEditorModal.tsx`, `ScenarioLibraryModal.tsx`, `RoomLobbyModal.tsx`, `apps/sim-server/src/scenario_manager.ts` | **BROKEN**: Repeated Save Draft kept issuing `POST` instead of `PUT` (failing duplicate ID); `handlePublish` continued even if save failed; `LAUNCH ROOM` didn't preselect chosen scenario; `archiveScenario`/`deleteScenario`/`publishScenario` lacked backend permission guards. | **FIXED & VERIFIED**: `persistedCustomId` transitions cleanly to `PUT`; publish aborts on save error; `launchScenarioInLobby(scn.id)` preselects scenario on Create Room tab; `scenario_manager.ts` & `routes/scenarios.ts` enforce `MANAGE_SCENARIOS`. | `tests/scenarios.test.ts` (14/14), `tests/deployment.test.ts` |
| Scenario author & immutable version playback | `apps/sim-server/src/session_manager.ts`, `replay_manager.ts` | **INCOMPLETE**: Sessions referenced live `scenario_id` rather than immutable published `scenario_versions` snapshot. | **FIXED & VERIFIED**: `sessions` stores `scenario_version` + `scenario_snapshot_json` (Schema v2 migration). | `tests/deployment.test.ts` |

### Phase 6: Full System Integration and End-to-End Verification

| Requirement | Source-Code Evidence | Baseline Status Before Phase 8 Fix | Phase 8 Remediation & Current Status | Test / Browser Evidence |
| :--- | :--- | :--- | :--- | :--- |
| TypeScript monorepo & standalone Node execution | `packages/engine/package.json`, `tsconfig.tsbuildinfo`, `scripts/build-airgap-package.mjs` | **BROKEN IN PRODUCTION**: Stale `tsconfig.tsbuildinfo` skipped emitting `packages/schema/dist`; `packages/engine/package.json` lacked `"type": "module"`, compiling CommonJS `__exportStar` that crashed ESM `node dist/index.js` (`ERR` missing `BUILT_IN_SCENARIOS`). | **FIXED & VERIFIED**: Added `*.tsbuildinfo` to `.gitignore`, cleaned stale cache, added `"type": "module"` to `packages/engine/package.json`, verified `node dist/index.js` executes cleanly standalone. | `pnpm -r build`, `tests/deployment.test.ts` |
| White Cell injects, PACE & SAGAT probes | `packages/engine/src/engine.ts`, `commgraph.ts`, `apps/sim-server/src/routes/probes.ts`, `diagnoses.ts`, `apps/web/src/components/CommsTerminal.tsx` | **BROKEN**: `engine.ts` ignored `EW_JAMMING`, `CYBER_ATTACK`, `COMM_JAM`, `WEATHER_EVENT` injects emitted by UI; `probes.ts` crashed on `questions[]` without `.question`/`.level`, blocked all roles after 1 user answered, and leaked `groundTruthSummary` / `allScheduledProbes`; `CommsTerminal` lacked PACE selector. | **FIXED & VERIFIED**: Handled all inject types in `engine.ts` + `commgraph.ts` + `diagnoses.ts`; mapped `questions[]` to `question`/`level` in `probes.ts` with per-user filtering & redaction; added PACE selector (`PRIMARY`..`EMERGENCY`) in `CommsTerminal.tsx` & `messages.pace_tier` DB column. | `tests/integration_e2e.test.ts` (24/24), `tests/deployment.test.ts` |
| Air-gap & external asset removal | `apps/web/index.html`, `apps/web/src/index.css`, `apps/sim-server/src/app.ts` | **NON-COMPLIANT**: UI imported external `fonts.googleapis.com` & `fonts.gstatic.com` stylesheets. | **FIXED & VERIFIED**: Removed external `<link>` and `@import`; configured local system typography tokens; mounted compiled `apps/web/dist` directly on `sim-server` via `@fastify/static` with strict CSP. | `Select-String` scan of `apps/web/dist`, `tests/deployment.test.ts` |

### Phase 7: Advanced AAR Analytics and Report Validation

| Requirement | Source-Code Evidence | Baseline Status Before Phase 8 Fix | Phase 8 Remediation & Current Status | Test / Browser Evidence |
| :--- | :--- | :--- | :--- | :--- |
| Zero fabrication & telemetry integrity | `apps/sim-server/src/aar_analytics.ts`, `apps/web/src/components/AARModal.tsx` | **FABRICATED DATA**: `aar_analytics.ts` returned hardcoded constants (`2/3`, `0.1`, `4`, `82`, `4.5`, `7.2`, `0.8`, `0.75`, `link-hq-strike`); `AARModal.tsx` rendered fake defaults (`88`, `85`, `91`, `90`, `82`, `78`) when real values were 0. | **FIXED & VERIFIED**: Added `getSessionOutcomeTelemetry()` deriving real objectives/casualties/assetLoss/PACE/EMCON telemetry from engine/snapshots/DB; replaced UI defaults with `?? 0` or `N/A` when unadministered. | `tests/aar_analytics.test.ts` (12/12), `tests/deployment.test.ts` |
| Decision reconstruction & AAR RBAC | `apps/sim-server/src/aar_analytics.ts`, `routes/aar.ts`, `apps/web/src/components/AARModal.tsx` | **INSECURE / BROKEN**: `AARAnalyticsService.isInstructor()` granted `OBSERVER` instructor rights; `getDecisionReconstruction` used wrong snapshot JSON keys (`playerBeliefs`/`commLinks`); `CSV`/`Print` buttons used unauthenticated links returning 401; XSS / CSV formula injection unescaped. | **FIXED & VERIFIED**: Removed `OBSERVER` from `isInstructor()`; fixed snapshot property paths (`parsed.beliefs`, `parsed.commGraph.links`); added `includeGroundTruth` redaction; escaped HTML & CSV formulas (`escapeHtml`/`escapeCsv`); updated `AARModal.tsx` to use authenticated `authFetch`. | `tests/aar_analytics.test.ts` (12/12), `tests/security_audit.test.ts` |

---

## 3. Browser Verification Status

- Live production server (`node apps/sim-server/dist/index.js` serving compiled `apps/web/dist`) was started on `http://localhost:3001` and inspected via the Browser QA Auditor (`chrome_devtools` MCP).
- **Host Environment Block:** Live Chrome browser UI verification could not execute because Google Chrome was not launched with remote debugging enabled on the host (`ENOENT: C:\Users\kunal\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`).
- **Compensating Verification:** Frontend TypeScript build (`vite build`), zero-external-asset bundle inspection, static HTML/JS/CSS serving with CSP headers, and complete end-to-end HTTP/WebSocket authentication, room, simulation, replay, AAR, CSV/HTML export, restart, and backup/restore flows were verified programmatically against the running air-gapped server in `apps/sim-server/tests/deployment.test.ts`. Interactive Chrome inspection should be executed once remote debugging (`chrome://inspect/#remote-debugging`) is enabled on an operator workstation.
