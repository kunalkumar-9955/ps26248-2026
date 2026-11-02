# PS 26248: Remaining Work & Implementation Roadmap

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Problem Statement ID:** PS 26248  
**Department:** Ministry of Defence / Defence Services Staff College (DSSC)  
**Date:** 2026-10-10

---

## Priority Order of Implementation

```mermaid
flowchart TD
    P1[Phase 1: Critical Bug Fixes\nAAR Crash, Comms Latency, Probe Loop] --> P2[Phase 2: PACE Link Failover & Telemetry\nReal Multi-Tier Comms Routing & CSV Export]
    P2 --> P3[Phase 3: Event Persistence & Replay\nSQLite Events Log & Timeline Scrubber]
    P3 --> P4[Phase 4: Multi-User Lobby & Role Guards\nRoom Management, Presence & Auth Guards]
    P4 --> P5[Phase 5: Instructor Scenario Builder\nVisual Scenario Creation & Validation]
```

---

## Phase 1: Critical Bug Fixes (High Priority — Immediate)

### 1.1 Fix AAR Scoring Crash
- **Problem:** `GET /api/aar/:sessionId` throws 500 error `Cannot read properties of undefined (reading 'includes')` when decisions are submitted.
- **Affected Files:**
  - `packages/engine/src/scoring.ts`
  - `apps/sim-server/src/routes/aar.ts`
- **Solution:**
  - Ensure `decision.rationaleTags` defaults to `[]` and `decision.sourcesUsed` defaults to `[]` in `scoring.ts` and in database row hydration in `aar.ts`.
  - Add null-coalescing guards for all decision array operations.
- **Verification:**
  - Submit order in browser -> Open AAR Debrief modal -> Confirm modal renders with live composite scores and DSSC recommendations.

### 1.2 Fix Message In-Transit Latency & Delivery Persistence
- **Problem:** Messages delivered in future ticks appear in recipient comms terminal immediately, and database status never transitions from `PENDING` to `DELIVERED`.
- **Affected Files:**
  - `apps/sim-server/src/session_manager.ts`
  - `apps/sim-server/src/routes/messages.ts`
- **Solution:**
  - In `sessionManager.executeTick()`, execute `UPDATE messages SET status = 'DELIVERED' WHERE session_id = ? AND status = 'PENDING' AND delivered_at_tick <= ?`.
  - In `sendStateToClient()` and `GET /api/messages/:sessionId`, filter out un-delivered messages (`delivered_at_tick <= currentTick`) for trainee roles.
- **Verification:**
  - Transmit high-latency message -> verify it does not appear in recipient terminal until arrival tick -> verify database status shows `DELIVERED`.

### 1.3 Fix SAGAT Freeze Probe Re-prompting Loop
- **Problem:** After a trainee submits their response to a flash probe, the probe modal re-opens because `/api/probes/:sessionId` returns all probes in the 30-tick window regardless of prior response.
- **Affected Files:**
  - `apps/sim-server/src/routes/probes.ts`
- **Solution:**
  - In `GET /api/probes/:sessionId`, query `probe_responses` table for the session and user/role, filtering out any `probeId` that has already been answered.
- **Verification:**
  - Answer probe at Tick 30 -> verify modal closes cleanly and does not re-open during ticks 31–60.

---

## Phase 2: PACE Link Failover & Tactical Comms (High Priority)

### 2.1 Implement Multi-Link PACE Failover
- **Problem:** All transmissions currently route through a single default link (`links[0]`), ignoring PACE tiers (PRIMARY, ALTERNATE, CONTINGENCY, EMERGENCY).
- **Affected Files:**
  - `packages/engine/src/commgraph.ts`
  - `apps/sim-server/src/session_manager.ts`
  - `apps/web/src/components/CommsTerminal.tsx`
- **Solution:**
  - Add link lookup by sender/receiver domain or role in `commgraph.ts`.
  - Implement active PACE tier selection per role/unit (Primary VHF/UHF -> Alternate HF -> Contingency SATCOM -> Emergency Courier/Runner).
  - When the active link is degraded or jammed, enable manual or automatic failover.
  - Add interactive PACE tier selector and current channel indicator to `CommsTerminal.tsx`.
- **Verification:**
  - White Cell injects RF Barrage jamming on VHF (Primary) -> Trainee switches to HF (Alternate) -> Message successfully delivers over Alternate link.

### 2.2 Add AAR Dossier CSV Export
- **Problem:** AAR only provides JSON download and browser printing. Defence instructors require tabular CSV dossiers for spreadsheet evaluation.
- **Affected Files:**
  - `apps/sim-server/src/routes/aar.ts`
  - `apps/web/src/components/AARModal.tsx`
- **Solution:**
  - Add `GET /api/aar/:sessionId/csv` endpoint returning comma-separated performance breakdown, decisions log, and probe scores.
  - Add "CSV" export button in `AARModal.tsx`.
- **Verification:**
  - Click "CSV" button in AAR modal -> download valid CSV file containing structured scores, decisions, and telemetry.

---

## Phase 3: Event Persistence & Replay Scrubber (COMPLETED)

### 3.1 Persist Simulation Events to SQLite
- **Status:** COMPLETED & VERIFIED
- **Implementation:**
  - Added `sim_events`, `session_snapshots`, and `injects` tables with compound indices in `apps/sim-server/src/db.ts`.
  - Structured event payload serialization with stable IDs, session ID, tick, and event types (`TICK_COMPLETED`, `DECISION_RECORDED`, `INJECT_TRIGGERED`, `PROBE_ANSWERED`, `MESSAGE_SENT`).
  - Periodically auto-snapshots full engine world state every 25 ticks in `session_snapshots`.
  - Added `replay_manager.ts` and `/api/replay/*` routes in `apps/sim-server/src/routes/replay.ts`.

### 3.2 Post-Mission Decision Timeline & Replay Scrubber UI
- **Status:** COMPLETED & VERIFIED
- **Implementation:**
  - Implemented `ReplayTimelineBar.tsx` tactical scrubber HUD with Play/Pause, step backward/forward, speed toggles (0.5×–10×), and jump-to-marker controls (Decisions, Injects, Probes).
  - Integrated into `AARModal.tsx` ("REPLAY TIMELINE" button) and `SimulationContext.tsx`.
  - Built deterministic state reconstruction: fetches nearest snapshot and fast-forwards deterministic Mulberry32 simulation without mutating live session data or emitting duplicate live events.
  - Implemented role-based historical perspective filtering: Trainee roles receive only their own isolated belief tracks and messages; Ground Truth is strictly secured and returns 403 Forbidden for unauthorized roles.
  - Verified in browser with full timeline scrub, playback from tick 102 through 171, perspective switching, and clean exit.

---

## Phase 4: Room Management, Multi-Client Lobby & Security (COMPLETED)

### 4.1 Room Management & Participant Presence
- **Status:** COMPLETED & VERIFIED
- **Implementation:**
  - Added `rooms`, `room_members`, `auth_tokens`, and `audit_logs` SQLite tables with foreign keys and compound indices in `db.ts`.
  - Built `RoomManager` service in `room_manager.ts` supporting creation, unique tactical join codes (`ALPHA-xxx`, `BRAVO-xxx`, `TIGER-xxx`), capacity limits, role assignment, readiness, and multi-tab socket presence tracking.
  - Built `RoomLobbyModal.tsx` and updated `Header.tsx` with lobby entrance, active join code badge, and authenticated officer profile switcher.
  - Handled multi-tab disconnects, temporary network interruptions, and reconnect state restoration without session data corruption.

### 4.2 Endpoint Role Authorization & Trust Boundary Guards
- **Status:** COMPLETED & VERIFIED
- **Implementation:**
  - Implemented server-side authentication service (`AuthService`) with cryptographic 24h tokens and scrypt password hashing.
  - Implemented brute-force rate-limiting (`RateLimiter`) for login and room join attempts.
  - Added centralized permissions matrix (`checkPermission`) in `auth/permissions.ts`.
  - Enforced server-verified role resolution on HTTP endpoints and WebSocket connections; eliminated client-forged role headers.
  - Trainees and observers are strictly barred from triggering adversarial injects, retrieving ground truth, or issuing unauthorized orders.
  - All privileged actions are recorded in SQLite `audit_logs` table.
  - Verified with 16 automated tests in `tests/rooms.test.ts` (43/43 workspace tests pass) and browser E2E verification.

---

## Phase 5: Instructor Scenario Builder & Scenario Library (COMPLETED)

### 5.1 Scenario Library & Version Catalog
- **Status:** COMPLETED & VERIFIED
- **Implementation:**
  - Added `custom_scenarios` and `scenario_versions` tables in SQLite `db.ts` with indices and immutable version archival.
  - Built `ScenarioManager` (`apps/sim-server/src/scenario_manager.ts`) supporting full scenario CRUD, validation, sandboxed playtest execution, duplication, version publishing, archiving, restoring, safe deletion, and JSON export/import.
  - Implemented complete instructor-facing `ScenarioLibraryModal.tsx` with search, difficulty filters, status filters, sorting, cards, engine validation badges, version history, duplicate, export, import, archive, delete, and playtest launcher.
  - Added dynamic scenario loading in `RoomLobbyModal.tsx`, allowing exercise rooms to be launched with any custom or built-in scenario.

### 5.2 Tactical Scenario Editor (11 Sections)
- **Status:** COMPLETED & VERIFIED
- **Implementation:**
  - Built comprehensive `ScenarioEditorModal.tsx` with 11 functional tabs:
    1. **General Information**: Scenario ID, title, description, commander's intent, max ticks, tags.
    2. **Map & Terrain**: Tactical Canvas grid with zoom/pan, coordinate display, and terrain painting (OPEN, FOREST, HILLS, URBAN, WATER, ROAD) with realistic modifiers.
    3. **Units & Entities**: Blue/Red/Neutral forces, callsigns, positions, concealment, strength, sensors.
    4. **Mission Objectives**: Secure zones, radius, side, required entity types, scoring weights.
    5. **Communication Network**: Comm nodes, links, frequencies, bandwidth, latency, and reliability.
    6. **PACE Configuration**: Primary, Alternate, Contingency, Emergency routing hierarchy with allocation breakdown.
    7. **Degradation Profiles**: BASELINE, CONTESTED, DENIED presets with fine-grained parameter sliders (loss, delay, jamming, GPS denial, bit corruption, spoofing).
    8. **Timed Injects**: Timeline editor for scheduled adversarial actions (JAM_BURST, COMM_FAILURE, SPOOF, CYBER, WEATHER, etc.).
    9. **SAGAT Freeze Probes**: Situation awareness freeze probes, questions, scoring rules, time limits.
    10. **Scoring Rubric**: Process weights (decision latency, info age, PACE usage, EMCON discipline, SA) and outcome weights.
    11. **Validation & Preview**: Live schema & engine validation feedback, sandboxed 30-tick dry run via `SimulationEngine`, draft saving, and immutable version publishing.
  - Verified with 14 automated unit/integration tests in `tests/scenarios.test.ts` (57/57 monorepo tests passing) and end-to-end API lifecycle verification.

---

## Phase 6: Full System Integration, Previous-Phase Revalidation & End-to-End Verification (COMPLETED)

### 6.1 Previous-Phase Revalidation & Defect Remediation
- **Status:** COMPLETED & VERIFIED
- **Audit Deliverable:** `docs/PHASE_6_PREVIOUS_PHASE_AUDIT.md` (35-requirement traceability matrix, 100% compliant).
- **Security Defect Fixes Applied:**
  1. **Replay Route Auth Escalation Fix:** Eliminated unauthenticated caller fallback to `WHITE_CELL_DIRECTOR` in `apps/sim-server/src/routes/replay.ts`. Defaulted caller role to `OBSERVER` and strictly enforced 403 Forbidden on ground-truth requests from trainees.
  2. **Session Controls Auth Protection:** Secured `POST /api/sessions/:id/inject`, `start`, `pause`, `step`, and `speed` with `requireAuth` and strict instructor/director checks, returning 403 Forbidden to trainees.
  3. **Observer Mutation Enforcement:** Protected HTTP endpoints for decisions, diagnoses, messages, and SAGAT probes against `OBSERVER` mutations, matching WebSocket security guards.
  4. **Scoring Engine Resilience:** Added defensive fallback weights in `packages/engine/src/scoring.ts` to prevent `NaN` outcomes when partial rubrics are provided.

### 6.2 Complete 27-Step End-to-End Integration Suite
- **Status:** COMPLETED & VERIFIED
- **Implementation:**
  - Authored `apps/sim-server/tests/integration_e2e.test.ts` executing the complete 27-step user journey across 4 authenticated contexts (1 Instructor, 3 Trainees, 1 Observer).
  - Full workflow verified:
    1. Authenticate Instructor (`usr-white-cell` / `director`).
    2. Create 11-section tactical scenario with realistic forces and comms topology.
    3. Paint tactical terrain grid (HILLS, FOREST, ROAD, OPEN).
    4. Validate scenario with engine validation checks.
    5. Publish immutable version into `scenario_versions` table.
    6. Create room with unique tactical join code (`ALPHA-xxx`).
    7. Authenticate 3 trainees (`hq_cmd`, `land_cmd`, `air_ctrl`) and join via code.
    8. Assign operational roles (`HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`).
    9. Verify multi-user socket presence and online roster flags.
    10. Start exercise bound to published scenario snapshot.
    11. Advance simulation ticks deterministically.
    12. Execute live adversarial EW jamming inject.
    13. Transmit messages with real PACE routing, delay, degradation, and delivery.
    14. Verify strict role-based information isolation (trainees receive zero ground truth).
    15. Submit tactical order with confidence, rationale, and assessed info quality.
    16. Submit outage diagnosis and receive ground-truth causal feedback.
    17. Execute SAGAT freeze probe and score against true hostile entity count.
    18. Pause and resume exercise room lifecycle cleanly.
    19. Disconnect and reconnect trainee socket without state corruption.
    20. Reconnected user recovers authorized belief state.
    21. Complete exercise to `COMPLETED` status.
    22. Open AAR and calculate composite, process, and outcome scores.
    23. Seek historical ticks deterministically via `replayManager`.
    24. Verify role isolation in replay (403 on trainee ground truth requests).
    25. Export structured AAR in JSON and tabular CSV.
    26. Simulate server restart via DB & SessionManager rehydration.
    27. Verify all historical records survive restart with 100% consistency.
- **Suite Verification Results:**
  - 81 / 81 tests passing across monorepo (`packages/engine`: 13, `apps/sim-server`: 68).
  - Typecheck: 0 errors across monorepo.
  - Production build: Clean bundle generated.
  - 100% Air-Gapped / Offline compliant.

---

## Phase 7: Advanced AAR Analytics, Performance Evaluation & Report Validation (Completed)

### 7.1 Scope & Accomplishments
1. **Analytical Framework & Math Models (`docs/AAR_MODEL.md`):**
   - Formal specification of metric formulas: Decision Latency, Information Age, Calibration Gap, SAGAT Endsley Levels 1-3, Outage Diagnosis Accuracy, PACE Adherence, and Team Divergence.
   - Decoupled 4-quadrant Process vs. Outcome classification with documented thresholds (60.0%) and fallback `INSUFFICIENT_EVIDENCE` state.
2. **Data Traceability & Zero Fabrication:**
   - 10 individual traceable performance metrics linked directly to immutable SQLite records.
   - Explicit `UNAVAILABLE` status and division-by-zero protection when actions/telemetry are missing.
3. **Historical Decision-Time Information Reconstruction:**
   - Reconstruction endpoint (`/api/aar/:sessionId/decision/:decisionId`) restoring exact messages, PACE tier, link states, belief tracks, and subsequent events at decision tick.
   - Ground truth strictly redacted (`403 / REDACTED`) for trainee roles; full access for White Cell Director.
4. **Situation-Awareness & Team Analytics:**
   - SAGAT freeze probe scoring across Perception, Comprehension, Projection. Explicitly disclosed as instructor-adjustable training heuristic.
   - Team report showing cross-role comparison matrix and shared SA divergence area.
5. **Instructor Annotations System:**
   - Persistent `instructor_annotations` SQLite table with foreign keys and compound indices.
   - Full role-guarded CRUD (`POST`, `PUT`, `DELETE` restricted to Instructors/Directors).
   - Baseline simulation telemetry remains unaltered.
6. **Multi-Format Export Dossiers:**
   - Versioned JSON export schema `ps26248-aar-v2.0` with cryptographic event provenance.
   - RFC 4180 quote-escaped CSV export with 7 structured data sections.
   - Print-ready HTML evaluation sheet formatted for PDF generation with DSSC headers.
7. **10-Tab Operations Center UI (`AARModal.tsx`):**
   - Overview, Individual Performance, Process vs Outcome, Team Performance, Decision Timeline (with Jump to Replay), Comms Review, Situation Awareness, Diagnosis Review, Annotations, and Export Dossier.
8. **Test Verification:**
   - 93 / 93 tests passing across workspace (`packages/engine`: 13, `apps/sim-server`: 80).
   - Full browser execution verified at Tick 600.

---

## Phase 8: Planned Future Scope (Awaiting User Review)

1. **Multi-Room High-Concurrency Load Testing:**
   - Execute stress testing with 5+ concurrent rooms and 30+ simultaneous trainee sockets.
2. **Dynamic Red-Cell Adversary AI Injects (Offline Heuristics):**
   - Pure deterministic rule-based adversary maneuvers reacting to trainee radio emissions.
3. **Advanced Offline WebAudio Synthesis:**
   - Synthesize simulated RF static and voice chatter using local WebAudio API filters.
