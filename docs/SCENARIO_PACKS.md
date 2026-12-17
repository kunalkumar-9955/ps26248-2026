# PS 26248: Ready-to-Use Fictional Training Scenario Packs

**Source Module:** `packages/engine/src/training_packs.ts` (`createBuiltInTrainingPacks()`)  
**Seed Behavior:** Automatically seeded idempotently during `initDatabase()` (`seedTrainingContent()` in `apps/sim-server/src/db.ts`) into `custom_scenarios`, `scenario_versions` (`v1`), and `training_exercises`.

All six scenario packs are strictly fictional decision-making training exercises designed for Defence Services Staff College (DSSC) education. They contain no real-world operational plans, real infrastructure details, or actionable targeting data.

---

## 1. Scenario Pack Inventory

| Pack Code | Exercise ID | Fictional Title | Domain | Difficulty | Intended Participant Roles | Horizon |
| :---: | :--- | :--- | :--- | :---: | :--- | :---: |
| **`PACK-01`** | `ex-pack-01` | **PACK 01: GREY SIGNAL** | `DEGRADED_COMMUNICATION` | `CONTESTED` | `HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER` | 360 ticks |
| **`PACK-02`** | `ex-pack-02` | **PACK 02: MIRAGE LEDGER** | `CONFLICTING_INFORMATION` | `CONTESTED` | `HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER` | 400 ticks |
| **`PACK-03`** | `ex-pack-03` | **PACK 03: IRON NEXUS** | `MULTI_DOMAIN_COORDINATION` | `CONTESTED` | `HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`, `MARITIME_OFFICER`, `CYBER_EW_SPECIALIST` | 420 ticks |
| **`PACK-04`** | `ex-pack-04` | **PACK 04: BLACKOUT RELAY** | `COMMUNICATION_FAILURE` | `DENIED` | `HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`, `CYBER_EW_SPECIALIST` | 400 ticks |
| **`PACK-05`** | `ex-pack-05` | **PACK 05: FLASHPOINT ZERO** | `TIME_CRITICAL_DECISION` | `CONTESTED` | `HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER` | 300 ticks |
| **`PACK-06`** | `ex-pack-06` | **PACK 06: ECLIPSE MATRIX** | `COMPOUND_DEGRADATION` | `DENIED` | `HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`, `MARITIME_OFFICER`, `CYBER_EW_SPECIALIST` | 480 ticks |

---

## 2. Pedagogical Focus & Simulation Events per Pack

### Pack 1 (`PACK-01`): Grey Signal — Degraded Communication
- **Scenario ID:** `22222222-0001-0001-0001-000000000001`
- **Decision Dilemmas:** Delayed track updates, T+15 `JAM_BURST` terrain masking (`lossRate: 0.65`, `garbleRate: 0.4`), and T+40 `COMM_FAILURE` cutting the Primary VHF link (`lossRate: 1.0`).
- **Measured Objectives:** Execute PACE fallback (`>= 1` non-Primary transmission/switch), communicate information uncertainty (`>= 0.3`), document command rationale (`>= 1` substantive decision), and maintain SA under delay (`>= 0.6` SAGAT accuracy).

### Pack 2 (`PACK-02`): Mirage Ledger — Conflicting Information
- **Scenario ID:** `22222222-0002-0002-0002-000000000002`
- **Decision Dilemmas:** T+12 `FALSE_ISR` injects an unreliable Grade-D4 decoy signature while friendly recon holds ground truth elsewhere; tests source-reliability verification vs premature engagement.
- **Measured Objectives:** Contradiction recognition (`>= 0.5`), confidence calibration alignment (`>= 0.65`), and cross-role verification coordination (`>= 1` peer contact).

### Pack 3 (`PACK-03`): Iron Nexus — Multi-Domain Coordination
- **Scenario ID:** `22222222-0001-0001-0001-000000000003`
- **Decision Dilemmas:** Five simultaneous cells across Land, Air, Maritime (`DEFENSIVE_UNIT`), and Cyber/EW (`RELAY`) under T+18 `JAM_BURST` and T+35 `CYBER_COMPROMISE`.
- **Measured Objectives:** Cross-role synchronization (`>= 2` unique peer roles), cyber/EW diagnosis (`>= 0.5`), rationale depth (`>= 1`), and shared SAGAT accuracy (`>= 0.6`).

### Pack 4 (`PACK-04`): Blackout Relay — Communication Network Failure
- **Scenario ID:** `22222222-0001-0001-0001-000000000004`
- **Decision Dilemmas:** Sequential cascading failures: T+10 `PACE_FAILURE` takes down Primary UHF (`lossRate: 1.0`), followed by T+30 `JAM_BURST` degrading Alternate HF (`lossRate: 0.85`, `garbleRate: 0.7`), requiring Contingency/Emergency recovery and fault root-cause discrimination.
- **Measured Objectives:** Accurate diagnosis accuracy (`>= 0.6`), multi-step PACE fallback transmissions (`>= 2`), and uncertainty communication (`>= 0.3`).

### Pack 5 (`PACK-05`): Flashpoint Zero — Time-Critical Decision Making
- **Scenario ID:** `22222222-0001-0001-0001-000000000005`
- **Decision Dilemmas:** Compressed horizon (300 ticks) with T+8 `GPS_DENIAL` navigation drift forcing fast yet justified QRF and Fast-Air coordination under positional uncertainty.
- **Measured Objectives:** Decision latency mean (`<= 45s`), confidence calibration under time stress (`>= 0.6`), and written rationale (`>= 1`).

### Pack 6 (`PACK-06`): Eclipse Matrix — Compound Degradation Capstone
- **Scenario ID:** `22222222-0001-0001-0001-000000000006`
- **Decision Dilemmas:** `DENIED` environment stacking overlapping T+10 `JAM_BURST`, T+22 `SPOOF` phantom contact, `CYBER_COMPROMISE`, and PNT uncertainty across all 5 joint staff roles.
- **Measured Objectives:** Combines `SELECT_PACE_FALLBACK`, `DIAGNOSE_COMM_FAILURE`, `RECOGNIZE_CONTRADICTION`, `COORDINATE_ACROSS_ROLES`, and `RECORD_DECISION_RATIONALE` (`>= 1` each / calibrated thresholds).

---

## 3. Validation & Disposable Sandbox Execution

- Schema validation against `ScenarioSchema` and `TrainingExerciseSchema` is automated in `packages/engine/tests/training_packs.test.ts`, verifying that all 6 packs run deterministically for 50 ticks inside `SimulationEngine` (`isReplayMode = true`) with matching deterministic event hashes.
- Instructors can trigger **Validate & Preview Sandbox** (`POST /api/training/preview`) directly from the UI before creating a live room; the preview executes inside an isolated disposable engine instance with verified zero database writes (`zeroProductionWrites: true`).
