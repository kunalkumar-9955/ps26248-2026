# PS 26248: Phase 9 Previous-Phase Audit & Pre-Phase Remediation Report

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Institution:** Ministry of Defence / Defence Services Staff College (DSSC), Wellington  
**Audit Date:** 2026-12-08  
**Baseline Verified Prior to Phase 9 Edits:** `109 / 109` tests passing (`13/13` engine, `96/96` sim-server), clean Vite + TypeScript builds and air-gapped packaging.

---

## 1. Mandatory Revalidation Against Source Code & Real Tests (Phases 3–8)

| Phase | Area | Verified Source Components | Baseline Status | Issues Identified During Phase 9 Inspection | Pre-Phase-9 Remediation Applied |
| :---: | :--- | :--- | :---: | :--- | :--- |
| **3** | Event Persistence, Snapshots & Replay | `apps/sim-server/src/db.ts`, `session_manager.ts`, `replay_manager.ts`, `routes/replay.ts`, `packages/engine/src/engine.ts` | **WORKING** (9/9 `replay.test.ts`, 13/13 engine) | Snapshot PRNG state, pending deliveries, role-scoped replay markers, and LRU scenario parse cache verified in code. Missing an explicit instructor `POST /api/sessions/:id/complete` lifecycle route to close sessions early and trigger curriculum/assessment archival. | Added explicit completion lifecycle in Phase 9 (`sessionManager.completeSession` + `POST /api/sessions/:id/complete`). |
| **4** | Multiplayer Lobby, Rooms & Role Security | `apps/sim-server/src/auth/*`, `room_manager.ts`, `routes/rooms.ts`, `ws.ts`, `apps/web/src/components/LoginModal.tsx`, `Header.tsx` | **WORKING** (16/16 `rooms.test.ts`, 7/7 `security_audit.test.ts`) | Password scrypt verification, hashed DB tokens, RBAC across 8 roles, cross-room HTTP/WS isolation (`4001`/`4003`), and log redaction all verified directly. | No defects blocking Phase 9; new Phase 9 routes preserve `requireAuth` and `checkPermission`. |
| **5** | Scenario Builder & Scenario Library | `apps/sim-server/src/scenario_manager.ts`, `routes/scenarios.ts`, `apps/web/src/components/ScenarioLibraryModal.tsx`, `ScenarioEditorModal.tsx` | **GAPS FOUND** (14/14 `scenarios.test.ts`) | 1. `ScenarioManager.createScenario()` defaulted sensor `accuracyPct` to `90` instead of `0.9` (`0..1` range).<br>2. `validateScenario()` did not catch unreachable objectives (out-of-bounds positions or missing `requiredEntityType`), missing inject `targetEntityId`/`targetLinkId` dependencies, missing comm node `entityId`, or contradictory rubric weights/all-down comm links.<br>3. Missing `GET /api/scenarios/:id/export` endpoint for scenario JSON export.<br>4. `/api/scenarios/:id/publish` wrapped `{ success, publishedVersion, scenario }` redundantly under `scenario`. | Fixed `accuracyPct: 0.9`, upgraded `validateScenario()` with reachability/dependency/rubric contradiction checks, added `GET /api/scenarios/:id/export`, and normalized `POST /api/scenarios/:id/publish` response. |
| **6** | System Integration & End-to-End Flow | `apps/sim-server/src/routes/{messages,decisions,diagnoses,probes}.ts`, `packages/engine/src/*`, `tests/integration_e2e.test.ts` | **WORKING** (24/24 `integration_e2e.test.ts`) | Inject types (`EW_JAMMING`, `CYBER_ATTACK`, `COMM_JAM`, `WEATHER`), PACE failover, SAGAT per-user questions mapping, and Red/Blue isolation confirmed in code and tests. | No breaking issues; Phase 9 Training Engine cleanly consumes real events from this pipeline. |
| **7** | Advanced AAR Analytics & Reports | `apps/sim-server/src/aar_analytics.ts`, `routes/aar.ts`, `apps/web/src/components/AARModal.tsx` | **WORKING** (12/12 `aar_analytics.test.ts`) | Verified real engine/snapshot outcome telemetry, zero hardcoded metric fabrication, HTML/CSV sanitization, authenticated blob downloads, and `OBSERVER` redaction. | Linked Phase 9 Post-Exercise Assessments & Training History directly to persisted `aar_reports` and `sim_events`. |
| **8** | Hardening, Backup/Recovery & Air-Gapped Deploy | `apps/sim-server/src/app.ts`, `backup_manager.ts`, `logger.ts`, `routes/admin.ts`, `scripts/build-airgap-package.mjs`, `tests/{security_audit,backup_recovery,performance,deployment}.test.ts` | **WORKING (API/CLI)** (16/16 Phase 8 tests) | Live Chrome browser automation remained blocked on the workstation due to `DevToolsActivePort` missing in Chrome User Data (`C:\Users\kunal\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`). Air-gapped bundle build and fresh-machine 23-step E2E CLI/HTTP/WS verification pass cleanly. | Explicitly documented live browser requirement for Phase 9 verification and built full browser workflow verification step into Phase 9 QA. |

---

## 2. Browser Revalidation Findings Prior to Phase 9

- At baseline check, Chrome remote debugging (`chrome://inspect/#remote-debugging`) is disabled on the host (`Test-Path DevToolsActivePort` returned `False`) and no `playwright` runner exists in `apps/web/package.json`.
- Architecture check confirms Vite frontend + Fastify + `@fastify/websocket` (`ws`) + TypeScript engine + `node:sqlite` (`DatabaseSync`) remain healthy, clean, and suitable for Phase 9 extension without changing core infrastructure.

---

## 3. Additional Pre-Existing Defects Found & Fixed During Phase 9 Verification

During Phase 9 automated testing against real multi-version curriculum and multiplayer room workflows, three additional concrete edge-case defects were identified and fixed cleanly:

1. **`apps/sim-server/src/scenario_manager.ts` (`publishScenario`)**: Previously read only `custom_scenarios.version`, allowing a second publication of pre-seeded versioned scenarios to emit a duplicate `version = 1` snapshot rather than strictly monotonically advancing above `MAX(version)` in `scenario_versions`. Fixed to compute `publishedVer` above `MAX(version)` cleanly.
2. **`apps/sim-server/src/room_manager.ts` (`joinRoomByCode`)**: Previously auto-allocated the first open operational role (`HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`, etc.) even when an `OBSERVER` system-role user joined via join code. Fixed to keep `user.systemRole === 'OBSERVER'` strictly restricted to `OBSERVER` unless explicitly assigned otherwise by a Director.
3. **`apps/sim-server/src/training_manager.ts` (`listCurriculums`)**: Previously filtered out any curriculum whose working row entered `DRAFT` while staff drafted `v2+`, even if an immutable `v1` had been published in `curriculum_versions`. Fixed so non-staff views continue resolving the active immutable published snapshot while leaving draft edits isolated from trainees.
4. **Live Chrome DevTools Host Block:** Re-verified on 2026-12-08 against standalone `http://127.0.0.1:3011` (`deploy/ps26248-airgap/dist/index.js`); Chrome DevTools MCP remained blocked because `C:\Users\kunal\AppData\Local\Google\Chrome\User Data\DevToolsActivePort` is absent on this host (`chrome://inspect/#remote-debugging` disabled).

