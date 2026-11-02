# PS 26248: System Implementation Audit Report

**Project Title:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Problem Statement ID:** PS 26248  
**Target Organization:** Ministry of Defence / Defence Services Staff College (DSSC)  
**Lead Auditor:** Antigravity Senior Engineering System  
**Date of Audit:** 2026-10-10  
**Environment:** Air-gapped / Local Development (Node.js v24.16.0, SQLite via node:sqlite, Fastify, React, Vite)

---

## 1. Repository Architecture Discovered

The repository is structured as a pnpm workspace monorepo consisting of 5 packages/apps:

```
e:\PS26248(2026)\
├── apps/
│   ├── web/                          # React 18 + Vite client (Tactical C2 Interface)
│   │   ├── src/
│   │   │   ├── components/           # TacticalMap, CommsTerminal, DecisionConsole,
│   │   │   │                         # DiagnosisPanel, WhiteCellControls, ProbeModal,
│   │   │   │                         # AARModal, Header
│   │   │   ├── context/SimulationContext.tsx  # WebSocket client & simulation state manager
│   │   │   ├── index.css             # Vanilla CSS tactical design system (1370 lines)
│   │   │   └── utils/audio.ts        # Tactical SFX synthesizer (Web Audio API)
│   └── sim-server/                   # Fastify backend with WebSockets & SQLite persistence
│       └── src/
│           ├── index.ts              # Server bootstrap, route & WS registration
│           ├── db.ts                 # SQLite connection & schema (node:sqlite)
│           ├── session_manager.ts    # In-memory ActiveSession orchestrator & DB sync
│           ├── ws.ts                 # Fastify WebSocket message router
│           └── routes/               # REST endpoints: aar, auth, decisions, diagnoses,
│                                     # messages, probes, scenarios, sessions
└── packages/
    ├── engine/                       # Core deterministic simulation engine
    │   ├── src/
    │   │   ├── engine.ts             # Authoritative simulation loop & entity manager
    │   │   ├── beliefstate.ts        # Per-player isolated belief state & track aging
    │   │   ├── commgraph.ts          # Tactical communication graph & link conditions
    │   │   ├── degradation.ts        # 6-stage degradation pipeline (loss, jam, spoof, latency)
    │   │   ├── detection.ts          # Sensor detection model & line-of-sight
    │   │   ├── eventstore.ts         # Immutable SimEvent store with SHA-256 integrity hash
    │   │   ├── rng.ts                # Mulberry32 seeded deterministic RNG
    │   │   ├── scenarios.ts          # Built-in tactical scenarios (Operation Silent Thunder, etc.)
    │   │   ├── scoring.ts            # DSSC scoring engine (Process & Outcome models)
    │   │   └── terrain.ts            # Discrete elevation, cover, and masking grid
    ├── schema/                       # Shared Zod schemas & TypeScript types
    └── config/                       # Shared configuration parameters
```

---

## 2. Working and Incomplete Features

### A. Fully Working Features
1. **Simulation Control & Clock:** Execute, Pause, Single-Tick Step, and dynamic speed (0.5× to 5×) working through both WebSocket and REST endpoints.
2. **Deterministic Seeded Simulation Engine:** Mulberry32 PRNG ensures that identical seeds produce bit-exact simulation progression, contact detections, and stochastic network degradation.
3. **Tactical Radar & Ground Truth Isolation:**
   - Trainees only see per-player belief states with uncertainty radii, confidence ratings, and opacity attenuation due to age.
   - White Cell Director (God Mode) sees absolute ground truth: raw positions, hostile tracks, and active EW jamming domes.
4. **Adversarial Injects & Degradation:** Barrage EW jamming, Cyber spoofing, cable/trunk severing, and Haboob dust storms alter link reliability, induce packet drops, and inject ghost tracks.
5. **Operational Directives & Rationale Capture:** Command orders recorded with decision type, military rationale text, confidence score (0-100%), and assessed information quality (0-100%).
6. **Root-Cause Comms Diagnosis:** Trainees analyze anomalies, select suspected root cause (EW Jamming, Cyber, Kinetic, Weather), submit evidence and remediation, and receive verified feedback.
7. **Situation Awareness Flash Probes (SAGAT):** Automatic simulation freeze at trigger tick (e.g., Tick 30), displaying a 30s countdown modal evaluating trainee awareness against ground truth.
8. **Air-Gapped Operation:** Pure local execution with zero outbound network calls, local Web Audio synthesis, and local SQLite persistence.

### B. Incomplete or Defective Features
1. **AAR Generation Endpoint Crash (CRITICAL BUG):** `GET /api/aar/:sessionId` fails with 500 error (`Cannot read properties of undefined (reading 'includes')`) when decisions are logged, because `scoring.ts` expects `d.rationaleTags` and `d.sourcesUsed` to be arrays, which were undefined on stored decision records.
2. **Message Delivery State Persistence:** Messages sent via `CommsTerminal` were saved in SQLite with `status = 'PENDING'`, but `sessionManager.executeTick()` never updated them to `'DELIVERED'` when the arrival tick was reached, and the client query fetched future messages prematurely.
3. **Active Probe Expiration / Re-triggering Bug:** `/api/probes/:sessionId` did not check if the current user had already answered a probe, causing the probe modal to re-appear repeatedly until the 30-tick window expired.
4. **PACE Automatic / Manual Failover:** Link objects contain `paceTier` metadata, but `sessionManager.sendMessage` unconditionally defaulted to `scenario.commLinks[0]` rather than looking up the active link between sender and recipient and falling back to Alternate/Contingency when Primary is down.
5. **Replay Player & Timeline Scrubber:** Although `EventStore` collects immutable events in memory, no frontend UI scrubber or playback engine exists for post-mission replay.
6. **AAR Exports:** JSON export is functional; PDF is only supported via browser print (`window.print()`); dedicated CSV tabular export is missing.
7. **Event Persistence:** Events in `EventStore` are purely in-memory; no SQLite `events` table exists, preventing mission state recovery after server restart.
8. **Scenario Editor:** Scenarios are hardcoded in TypeScript; no instructor visual scenario builder exists.
9. **Authentication & Authorization:** Mock authentication without password checks, route authorization guards, or security audit logs.

---

## 3. Exact Files and Modules Responsible

| Module / File Path | Responsibility | Audit Finding |
| :--- | :--- | :--- |
| `packages/engine/src/scoring.ts` | DSSC performance scoring | **Bug:** Crashes on line 97/105 if `d.rationaleTags` or `d.sourcesUsed` is undefined. |
| `apps/sim-server/src/session_manager.ts` | Session lifecycle & routing | **Bug:** `sendMessage` hardcoded to link 0; does not update delivered message status in DB. |
| `apps/sim-server/src/routes/probes.ts` | SAGAT probe retrieval | **Bug:** Does not filter out probes already answered in `probe_responses` table. |
| `apps/sim-server/src/routes/aar.ts` | After-Action Review generation | **Partial:** Returns JSON report; lacks CSV export route; uses hardcoded objective counts. |
| `apps/sim-server/src/db.ts` | SQLite schema and initialization | **Partial:** Missing `events` table and `audit_logs` table. |
| `apps/web/src/components/AARModal.tsx` | AAR presentation & dossier | **Partial:** Has JSON download and Print; lacks CSV download button. |
| `apps/web/src/components/CommsTerminal.tsx` | Radio terminal & link health | **Partial:** Shows links, but lacks manual PACE tier selector (Primary/Alternate/Contingency). |
| `apps/web/src/components/DecisionConsole.tsx` | Orders console | **Partial:** Does not allow selecting `rationaleTags` or `sourcesUsed`. |
| `apps/web/src/context/SimulationContext.tsx` | Frontend state & WS integration | **Partial:** Does not auto-reconnect WebSocket with exponential backoff on disconnect. |

---

## 4. Test Commands and Actual Results

All tests were executed against the actual workspace scripts without fabrication:

### A. Full Monorepo Build (`pnpm -r build`)
```
Command: pnpm -r build
Exit Code: 0
Output Summary:
  packages/schema: tsc --build (Done)
  packages/config: tsc --build (Done)
  packages/engine: tsc --build (Done)
  apps/sim-server: tsc (Done)
  apps/web: vite build (✓ 1515 modules transformed, built in 13.25s)
  Bundle size: index.html 1.07 kB, CSS 22.68 kB, JS 205.24 kB
```

### B. Typecheck Across Workspace (`pnpm -r typecheck`)
```
Command: pnpm -r typecheck
Exit Code: 0
Output Summary:
  packages/schema: tsc --noEmit (Done)
  packages/config: tsc --noEmit (Done)
  packages/engine: tsc --noEmit (Done)
  apps/sim-server: tsc --noEmit (Done)
  apps/web: tsc --noEmit (Done)
  Result: Zero TypeScript errors across all 5 packages.
```

### C. Test Suites Execution (`pnpm -r test`)
```
Command: pnpm -r test
Exit Code: 0
Output Summary:
  RUN v2.1.9 packages/engine
    ✓ tests/rng.test.ts (9 tests)
    ✓ tests/degradation.test.ts (2 tests)
    ✓ tests/engine.test.ts (2 tests)
    Engine Tests: 13 passed (13 total)

  RUN v2.1.9 apps/sim-server
    ✓ tests/server.test.ts (5 tests)
    Server Tests: 5 passed (5 total)

  Total: 18 tests passed across 4 test files.
```

### D. Live Browser End-to-End Verification (`browser_subagent`)
Executed on `http://localhost:5173`:
1. **Initial State:** Tactical radar rendered with range rings, sweep animation, live datalink indicator green, tick at 0.
2. **Execute Control:** Clicked EXECUTE; tick counter started advancing at 1 tick/second.
3. **Freeze Probe (SAGAT):** At Tick 30, simulation paused and displayed SAGAT modal with 30-second timer countdown and Perception question.
4. **Orders Submission:** Navigated to ORDERS tab, entered tactical rationale, clicked "COMMIT OPERATIONAL ORDER". Order logged successfully.
5. **Diagnosis Submission:** Navigated to DIAGNOSIS tab, entered observed telemetry, selected EW_JAMMING, submitted. "DIAGNOSIS VERIFIED" green banner appeared with realistic DSSC feedback.
6. **Comms Transmission:** Navigated to COMMS NET, transmitted tactical sitrep to Land Corps. Message appeared in cryptographic net log.
7. **White Cell Controls:** Switched role to "White Cell (Director)". God mode toolbar appeared with speed multipliers (0.5×, 1×, 2×, 5×) and adversarial inject triggers.
8. **AAR Modal Verification:** Attempted to open AAR dossier; failed initially due to backend 500 error in `scoring.ts` (documented below).

---

## 5. Confirmed Bugs and Reproduction Steps

### Bug 1: AAR Endpoint 500 Error (`Cannot read properties of undefined (reading 'includes')`)
- **Severity:** HIGH
- **Location:** `packages/engine/src/scoring.ts` line 97 and `apps/sim-server/src/routes/aar.ts` line 86.
- **Reproduction Steps:**
  1. Start a session and execute simulation.
  2. In the ORDERS tab, submit any operational decision with rationale.
  3. Attempt to fetch `/api/aar/:sessionId` or click the "AAR DEBRIEF" button in the UI.
  4. Backend throws: `TypeError: Cannot read properties of undefined (reading 'includes')`.
- **Root Cause:** Decision objects created via `/api/decisions/:sessionId` do not include `rationaleTags` (or default to an empty array). When `ScoringEngine.computePlayerScore` calls `d.rationaleTags.includes('INTENT_DRIVEN')` and `d.sourcesUsed.length`, it throws an unhandled TypeError.

### Bug 2: Messages Prematurely Retrieved and Stuck in `PENDING`
- **Severity:** MEDIUM
- **Location:** `apps/sim-server/src/session_manager.ts` lines 247-285 and 317-320.
- **Reproduction Steps:**
  1. Transmit a message on a link with 5-second latency.
  2. Message is saved with `sent_at_tick = 10`, `delivered_at_tick = 15`, `status = 'PENDING'`.
  3. Client query `SELECT * FROM messages WHERE session_id = ? AND to_role = ?` immediately retrieves the message at Tick 11.
  4. Even after Tick 15, `messages.status` remains `PENDING` in the database because `executeTick` never executes an `UPDATE messages SET status = 'DELIVERED'` query.

### Bug 3: Persistent Probe Re-prompting
- **Severity:** MEDIUM
- **Location:** `apps/sim-server/src/routes/probes.ts` lines 17-19.
- **Reproduction Steps:**
  1. Flash probe triggers at Tick 30.
  2. Trainee submits response; response is inserted into `probe_responses`.
  3. At Tick 34, frontend polls `GET /api/probes/:sessionId`.
  4. Route returns the same probe because it only checks `currentTick >= p.triggerTick && currentTick <= p.triggerTick + 30` without verifying if the user has already responded.

### Bug 4: Single Link Hardcoding (PACE Non-functional)
- **Severity:** MEDIUM
- **Location:** `apps/sim-server/src/session_manager.ts` lines 396-398.
- **Reproduction Steps:**
  1. Inspect `sendMessage` implementation: `const link = session.scenario.commLinks[0]; const linkId = link ? link.id : 'default-link';`.
  2. Regardless of who the recipient is, or whether the primary link is jammed, all transmissions are routed over the first link in the scenario link array.

---

## 6. Security and Data-Leakage Findings

1. **Information Isolation Integrity:** PASS. Verified in code and canvas renderer: trainees cannot inspect enemy entities or raw positions. Ground truth is strictly restricted to `WHITE_CELL_DIRECTOR`.
2. **Missing Endpoint Authorization Guards:** FINDING. Fastify REST routes (such as `/api/sessions/:id/inject` and `/api/sessions/:id/start`) do not validate whether the caller has the `WHITE_CELL_DIRECTOR` role; any client can issue HTTP POST requests to trigger God Mode injects or alter simulation state.
3. **Missing SQL Parameterization on Dynamic Filters:** PASS. All queries in `db.ts`, `session_manager.ts`, and route handlers use prepared statements (`db.prepare(...).all(...)`), preventing SQL injection.
4. **Air-Gap Compliance:** PASS. Zero external CDN dependencies, telemetry trackers, or external LLM API calls are present. Font fallbacks ensure visual rendering offline.

---

## 7. Remaining Work Ordered by Dependency and Priority

### Phase 1: Critical Bug Fixes (Immediate)
1. **Fix AAR Scoring Crash:** Add defensive guards (`d.rationaleTags ?? []`, `d.sourcesUsed ?? []`) in `scoring.ts` and `routes/aar.ts`.
2. **Fix Message Delivery State & Delayed In-Transit Filtering:** Update `session_manager.ts` so `executeTick` marks messages `DELIVERED` when tick reaches delivery tick, and only deliver messages whose `delivered_at_tick <= currentTick`.
3. **Fix Probe Re-prompting:** Exclude probes that the user has already answered by checking `probe_responses`.

### Phase 2: PACE Failover & Operational Enhancements
4. **Implement Real PACE Failover:**
   - Link selection by sender/receiver node in `commgraph.ts`.
   - Automatic or manual failover from PRIMARY to ALTERNATE / CONTINGENCY / EMERGENCY when PRIMARY status is DOWN or heavily jammed.
   - Add PACE selector in `CommsTerminal.tsx`.
5. **CSV & PDF Export Support in AAR:**
   - Add `/api/aar/:sessionId/csv` export endpoint.
   - Add CSV download button in `AARModal.tsx`.

### Phase 3: Event Store Persistence & Replay
6. **Persist Simulation Events to SQLite:**
   - Add `sim_events` table to `db.ts`.
   - Record events per tick in `session_manager.ts`.
   - Add `/api/sessions/:sessionId/events` endpoint.
7. **Replay Viewer Component:**
   - Build a Replay scrubber modal/panel allowing post-mission scrubbing through recorded ticks.

### Phase 4: Room Management, Auth & Scenario Editor
8. **Multiplayer Lobby & Participant Presence:**
   - Display active connected participants per session.
   - Handle client WebSocket reconnect with automatic backoff.
9. **Role Authorization Guards:**
   - Enforce White Cell role requirements on inject and session control endpoints.
10. **Interactive Scenario Builder:**
    - Build instructor scenario creation screen and `/api/scenarios` POST endpoint.
