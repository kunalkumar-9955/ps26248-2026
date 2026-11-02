# PS 26248: Tactical Scenario Authoring Guide & Specification
## Defence Services Staff College (DSSC), Wellington // Ministry of Defence
### Classification: RESTRICTED // OPERATIONAL TRAINING HEURISTIC

---

## 1. Executive Overview

The **Scenario Builder & Scenario Library** (Phase 5) is the primary directing-staff interface for creating, configuring, testing, and managing simulated multi-domain exercises in degraded communication environments.

All scenarios authored through the system operate under the following core tenets:
1. **Zero External Dependencies**: Map generation, terrain painting, entities, comms graph routing, and degradation modeling operate 100% locally with Canvas/SVG tactical graphics. No third-party tile servers or real-world operational geography are used.
2. **Deterministic Engine Compatibility**: Scenarios define initial state, deterministic Mulberry32 PRNG seed rules, communications topology, PACE fallback routing, and timed injects executed by `packages/engine`.
3. **Immutable Versioning**: When an exercise room launches or an AAR is generated, it references an immutable published snapshot (`scenario_versions`). Future modifications to the working scenario draft do not modify historical or active exercise records.
4. **Air-Gapped Operation**: Scenarios are stored locally in SQLite (`custom_scenarios`, `scenario_versions`) and can be exported/imported as self-contained JSON packages.

---

## 2. Scenario Data Schema (`ScenarioSchema`)

A complete operational scenario comprises the following validated specification:

```typescript
export interface Scenario {
  id: string;                                 // Stable UUID or 'scen-<hex>'
  version: number;                            // Incremental version counter (1, 2, ...)
  name: string;                               // Scenario title (1-200 chars)
  description: string;                        // Operational narrative / briefing
  commandersIntent: string;                   // Strategic objective & guidance
  difficultyPreset: 'BASELINE' | 'CONTESTED' | 'DENIED';
  maxDurationTicks: number;                   // Maximum simulation ticks (default: 600)
  map: ScenarioMap;                           // Tactical terrain grid & dimensions
  entities: Entity[];                         // Blue, Red, Neutral combat assets
  commNodes: CommNode[];                      // Communication network nodes
  commLinks: CommLink[];                      // RF & tactical datalink channels
  objectives: Objective[];                    // Mission milestone objectives
  degradationProfile: DegradationProfile;     // Baseline communication degradation
  injects: TimedInject[];                     // Scheduled timeline injects
  probeSchedule: ProbeSchedule[];             // SAGAT situation awareness freeze probes
  scoringRubric: ScoringRubric;               // Process and outcome scoring weights
  createdBy: string;                          // Author user ID
  createdAt: string;                          // ISO 8601 creation timestamp
  updatedAt: string;                          // ISO 8601 modification timestamp
  isBuiltIn: boolean;                         // True for DSSC standard scenarios
  tags: string[];                             // Search & filtering taxonomy
}
```

---

## 3. The 11 Editor Sections

The Scenario Editor (`ScenarioEditorModal.tsx`) provides 11 dedicated operational configuration sections:

### 3.1 Section 1: General Information
- **Title / Callout**: Operational code name (e.g., `Operation SILENT THUNDER`, `EXERCISE NILGIRI VANGUARD`).
- **Description**: Comprehensive mission background, adversary disposition, and theater intelligence briefing.
- **Commander’s Intent**: Clear operational objective and guidance for subordinate commander decision-making.
- **Difficulty Preset**: Sets the operational baseline (`BASELINE`, `CONTESTED`, `DENIED`).
- **Max Duration (Ticks)**: Simulation termination threshold (1 tick = 1 second real-time at 1x speed).
- **Taxonomy Tags**: Comma-separated domain and unit tags (`MOUNTAIN`, `EW`, `JOINT`, `STRIKE_CORPS`).

### 3.2 Section 2: Map and Terrain Editor
- **Configurable Dimensions**: Width and height (bounded between 10×10 and 100×100 grid cells).
- **Interactive Tactical Canvas**:
  - Cell rendering with dark operations-center tactical styling.
  - Interactive painting tools with 6 supported terrain types:
    - `OPEN`: Plains / open mobility (`concealmentMod: 0.1`, `movementMod: 1.0`, `commMod: 1.0`, `detectionMod: 1.2`).
    - `FOREST`: Dense canopy (`concealmentMod: 0.7`, `movementMod: 0.6`, `commMod: 0.6`, `detectionMod: 0.5`).
    - `HILLS`: Elevated ridgeline (`concealmentMod: 0.4`, `movementMod: 0.7`, `commMod: 0.8`, `detectionMod: 0.9`).
    - `URBAN`: Built-up sector (`concealmentMod: 0.6`, `movementMod: 0.5`, `commMod: 0.7`, `detectionMod: 0.6`).
    - `WATER`: Water obstacle (`concealmentMod: 0.0`, `movementMod: 0.1`, `commMod: 1.1`, `detectionMod: 1.0`).
    - `ROAD`: High-speed paved axis (`concealmentMod: 0.05`, `movementMod: 1.5`, `commMod: 1.0`, `detectionMod: 1.1`).
  - Zoom (`0.5×` to `2.5×`) and Pan navigation controls.
  - Cell inspector showing coordinates `(X, Y)` and terrain modifiers.

### 3.3 Section 3: Units and Entities
- Configure friendly forces (`BLUE`), adversary forces (`RED`), and civilian/neutral assets (`NEUTRAL`).
- Supported entity types: `PLATOON`, `COMPANY`, `HQ`, `RELAY`, `ISR_DRONE`, `CAS_ASSET`, `HELICOPTER`, `EW_TEAM`, `CYBER_DEFENCE`, `MANEUVER_UNIT`, `AMBUSH_UNIT`, `DEFENSIVE_UNIT`, `EW_ASSET`, `CYBER_NODE`.
- Properties:
  - Callsign and Display Name.
  - Initial Grid Coordinates `(X, Y)`.
  - Concealment Factor (`0.0` to `1.0`).
  - Combat Strength (`1` to `100`).
  - Sensor Package: Types (`VISUAL`, `RADAR`, `SIGINT`, `ISR`, `ACOUSTIC`), range, accuracy, and EMCON sensitivity.

### 3.4 Section 4: Mission Objectives
- Objectives define mission victory conditions evaluated by the simulation engine:
  - `label`: Objective name (e.g., `Secure Hill 422`).
  - `description`: Subordinate task guidance.
  - `side`: Targeted side (`BLUE` or `RED`).
  - `position`: Designated coordinate on grid.
  - `radiusGridUnits`: Control zone radius.
  - `requiredEntityType`: Optional requirement (e.g., must be reached by `PLATOON` or `COMPANY`).

### 3.5 Section 5: Communication Network Graph
- Visual configuration of command-and-control nodes and links:
  - **Comm Nodes**: C2 headquarters, tactical relays, and unit transceivers. Linked to combat entities.
  - **Comm Links**: Directional and bi-directional radio/satellite/datalink links between nodes.
  - Link Parameters:
    - Bandwidth (`Kbps`).
    - Nominal latency (`ms`).
    - Baseline reliability (`0.0` to `1.0`).
    - PACE Tier assignment (`PRIMARY`, `ALTERNATE`, `CONTINGENCY`, `EMERGENCY`).

### 3.6 Section 6: PACE Configuration
- Sets the communication redundancy fallback protocol across the joint force:
  - **PRIMARY (P)**: High-bandwidth tactical VHF/UHF or encrypted satellite datalink.
  - **ALTERNATE (A)**: Combat net radio (CNR) or digital HF frequency hopping.
  - **CONTINGENCY (C)**: Line-of-sight laser/optical or military satellite secondary burst channel.
  - **EMERGENCY (E)**: Tactical dispatch runner, survival beacons, or pyrotechnic visual signals.
- Overview matrix displays active node and link allocation counts per tier.

### 3.7 Section 7: Degradation Profiles
- Fine-grained environmental and adversary electromagnetic disruption controls:
  - **Latency Distribution**: Mean transit latency (`ms`) and standard deviation sigma (`ms`).
  - **Dropout Model**: Random, Gilbert-Elliott burst loss, or deterministic blackout.
  - **Bit Corruption**: Maximum coordinate distortion offset and strength telemetry error.
  - **GPS Denial**: Satellite navigation spoofing and coordinate drift per tick.
  - **Contradiction Rate**: Probability of contradictory SITREP delivery to test verification.
  - **Adversarial Spoofing**: Enemy message impersonation and deceptive report injection.
- Presets: Quick-select buttons for `BASELINE` (clean comms), `CONTESTED` (realistic electronic combat), and `DENIED` (severe multi-domain degradation).

### 3.8 Section 8: Timed Injects Timeline
- Chronological scheduling of dynamically triggered events:
  - Supported Inject Types: `JAM_BURST`, `COMM_FAILURE`, `JAM`, `CYBER`, `SPOOF`, `CONTACT`, `WEATHER`, `ISR_CONFLICT`, `PACE_FAILURE`, `CONTRADICTION`, `CYBER_COMPROMISE`, `GPS_DENIAL`.
  - Trigger Tick: Exact simulation tick when inject fires (0 to maxDurationTicks).
  - Target: Specific comm link ID, entity ID, or global network.
  - Duration: Effect lifespan in simulation ticks.

### 3.9 Section 9: Situation-Awareness Probes (SAGAT)
- Freeze probes triggered during exercise play to measure trainee SA without ground-truth leakage:
  - Trigger condition: Simulation tick timestamp.
  - Question types: Location identification, comm link status, unit status, contradictory report identification.
  - Target role: Commander role questioned (`HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`, etc.).
  - Time limit: 30-second response window before unfreezing.

### 3.10 Section 10: Scoring Rubric
- Configurable process and outcome weights normalized to 100%:
  - **Process Metrics**: Decision latency, information age, PACE discipline, EMCON adherence, diagnosis accuracy, multi-domain coordination, situation awareness, commander's intent alignment.
  - **Outcome Metrics**: Mission objective completion, time-to-objective, casualties, fratricide avoidance, strategic asset preservation.

### 3.11 Section 11: Validation and Sandboxed Playtesting
- **Pre-Flight Schema Validation**:
  - Checks map dimensions (10–100), entity coordinates inside bounds, blue force presence, duplicate IDs, comms link endpoints, and rubric normalization.
  - Distinguishes between blocking errors (cannot run) and operational warnings.
- **Sandboxed Engine Playtest**:
  - Direct execution of a 25–30 tick dry run inside a sandboxed `SimulationEngine` instance.
  - Verifies that movements, sensors, and communications step cleanly without runtime exceptions.
  - Displays ticks executed, final alive asset counts, and engine diagnostics.
- **Publish Release**: Commits immutable snapshot to `scenario_versions` for production exercise use.

---

## 4. Scenario Lifecycle

```mermaid
stateDiagram-v2
    [*] --> Draft: Create New / Duplicate Built-in
    Draft --> Draft: Edit Sections & Save Draft
    Draft --> Validated: Engine Validation Check
    Validated --> Playtested: Sandboxed Simulation Playtest
    Playtested --> Published: Publish Release (v1, v2)
    Published --> Exercise: Launch in Room Lobby
    Exercise --> Completed: Exercise Run & AAR Generated
    Draft --> Archived: Archive Scenario
    Archived --> Draft: Restore Scenario
```

---

## 5. REST API Reference

| Endpoint | Method | Role | Description |
| :--- | :---: | :---: | :--- |
| `/api/scenarios` | `GET` | Anyone | List scenarios with search, filter, and validation status |
| `/api/scenarios/:id` | `GET` | Anyone | Retrieve complete scenario JSON specification |
| `/api/scenarios/validate` | `POST` | Anyone | Validate scenario payload against simulation engine constraints |
| `/api/scenarios/playtest` | `POST` | Instructor | Execute sandboxed dry run through `SimulationEngine` |
| `/api/scenarios` | `POST` | Instructor | Create new custom scenario draft in SQLite |
| `/api/scenarios/:id` | `PUT` | Instructor | Update working scenario draft |
| `/api/scenarios/:id/duplicate` | `POST` | Instructor | Clone scenario into new independent record |
| `/api/scenarios/:id/publish` | `POST` | Instructor | Publish numbered immutable version to `scenario_versions` |
| `/api/scenarios/:id/archive` | `POST` | Instructor | Soft-archive scenario |
| `/api/scenarios/:id/restore` | `POST` | Instructor | Restore archived scenario |
| `/api/scenarios/:id` | `DELETE` | Instructor | Safely delete scenario draft (blocked if referenced by exercises) |
| `/api/scenarios/import` | `POST` | Instructor | Import scenario from JSON file payload |
