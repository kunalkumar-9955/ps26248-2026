# PS 26248: Instructor & Directing Staff Manual

**Application:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Release Version:** `1.15.0`  
**Audience:** Directing Staff, Exercise Controllers & Instructional Faculty (`INSTRUCTOR` / `WHITE_CELL_DIRECTOR`)

---

## 1. Authoring & Publishing Training Scenarios

Open **Scenarios** from the top header (`ScenarioLibraryModal`), click **Create New Scenario** (`ScenarioEditorModal`), and configure across 11 validated tabs:

1. **General:** Scenario title, narrative description, Commander's Intent, difficulty preset (`BASELINE`, `CONTESTED`, `DENIED`), and `maxDurationTicks` (`30–7200`).
2. **Map:** Sector grid dimensions (`10x10` to `100x100`) and terrain cell modifiers (`OPEN`, `FOREST`, `HILLS`, `URBAN`, `WATER`, `ROAD`).
3. **Entities:** Add Blue friendly units (including `HQ`, `PLATOON`, `CAS_ASSET`) and Red adversary/EW units (`EW_ASSET`, `CYBER_NODE`) with sensors (`RADAR`, `VISUAL`, `SIGINT`, `ISR`, `ACOUSTIC`). Unsaved edits are guarded by an inline discard confirmation modal and browser `beforeunload` warning.
4. **Objectives:** Tactical objectives with map sector coordinates, target side, and optional required entity type.
5. **Comms Graph:** Comm nodes tied to force entities and directional comm links (`fromNodeId`, `toNodeId`, bandwidth, latency, reliability, initial status).
6. **PACE Tiers:** Available `PRIMARY`, `ALTERNATE`, `CONTINGENCY`, `EMERGENCY` capabilities and doctrinal guidance notes per node.
7. **Degradation Profile:** Configure delay distributions, Gilbert-Elliott burst dropout, garbling, phantom spoofing, GPS drift, contradiction rates, and jamming levels.
8. **Timed Injects:** Schedule automatic tick-based disruptions (`EW_JAMMING`, `CYBER_COMPROMISE`, `COMM_FAILURE`, `WEATHER_EVENT`, `GPS_DENIAL`, `SPOOF`).
9. **SAGAT Probes:** Schedule paused or non-blocking situation-awareness checkpoints with structured questions.
10. **Scoring Rubric:** Calibrate Process vs Outcome evaluation weights (`0.0–1.0` per metric).
11. **Validation & Sandbox Playtest:** Run schema validation (catches missing BLUE units, out-of-bounds positions, dangling inject references, invalid rubric weights) and sandbox engine playtesting before **Publishing an Immutable Version** (`POST /api/scenarios/:id/publish`). Published versions remain permanently immutable for historical AAR reproducibility.

---

## 2. Building Training Curricula & Exercises (`TrainingHubModal`)

Open **Training Hub** (`#btn-training-hub`):
1. **Scenario Packs Tab (`PACKS`):** Browse the 5 built-in multi-domain DSSC training exercises (including bilingual `en`/`hi` localization status) or create custom exercise entries.
2. **Curriculum Builder Tab (`CURRICULUM`):** Sequence modules, assign passing threshold percentages per scenario, and edit metadata. Attempting to close the Training Hub while unsaved curriculum drafts exist triggers a discard confirmation guard cleanly.
3. **Publish Immutable Version:** Locks a numbered curriculum snapshot (`curriculum_versions`) linked automatically into rooms and AAR provenance records.

---

## 3. Multiplayer Room Setup & Participant Role Allocation

1. Open **Lobby** -> **Create Room** tab.
2. Select a **Scenario**, optional published **Curriculum**, and **Participant Limit**.
3. Share the generated **Join Code** with trainees or pre-assign specific officer billets/roles (`HQ_COMMANDER`, `LAND_COMMANDER`, `AIR_CONTROLLER`, `MARITIME_OFFICER`, `CYBER_EW_SPECIALIST`).
4. Review trainees joining the roster (`Waiting / Ready`) and launch the exercise session. Non-members and unauthorized trainees attempting cross-room access are rejected (`403`) cleanly.

---

## 4. Exercise Execution, Interventions & White Cell Control Room

Directing Staff controls appear in the header (`Play`, `Pause`, `Step`, `#btn-complete-exercise`) and the **White Cell Control Room** (`WhiteCellControls`) bar:
- **Ground-Truth Map:** Displays true unit positions, true adversary EW positions, and overall SA Divergence score across trainee cells (`GROUND TRUTH TELEMETRY`).
- **Live Injects & Manual Comms Degradation:** Trigger immediate `EW_JAMMING`, `CYBER_ATTACK`, `WEATHER_EVENT`, or targeted PACE degradation without editing scenario definitions mid-run.
- **SAGAT Probe Administration:** Trigger manual probes (`#btn-whitecell-probe`) or monitor scheduled probe completion status.
- **Adaptive Difficulty Engine Monitoring:**
  - Switch between `Manual` (`STATIC`), `Advisory (Recommended Approval)`, or bounded `Guided` modes (`AI_ENABLED=false` deterministic rule engine only).
  - Inspect rule-based difficulty shift proposals (Supportive relief vs Challenge escalation), enforce cooldown/freeze locks, approve/reject pending inject recommendations, or manually override difficulty level (`AdaptiveEngineTab`).
  - All approvals, overrides, and freezes log into `adaptation_events` and tamper-evident `audit_logs`.

---

## 5. Completing Exercises, Assessments, Replay & AAR Exports

1. Click **Complete Exercise** (`#btn-complete-exercise` or `#btn-whitecell-complete`) to finalize ticks cleanly and persist AAR evaluation snapshots.
2. **Objective Evaluation & Faculty Review (`TrainingHubModal` `ASSESSMENT` & `REVIEW` Tabs):** Score objective completion criteria and record confidential instructor remarks / individualized learner feedback.
3. **Historical Replay (`ReplayTimelineBar`):** As `WHITE_CELL_DIRECTOR`, toggle the perspective selector across `OVERLORD-CTRL` (Ground Truth + Adaptive Difficulty history) and every individual trainee belief state (`TRIDENT-MAIN`, `BRAVO-LEAD`, `EAGLE-EYE`, etc.) at any tick without mutating persisted simulation history.
4. **Full 11-Tab AAR Dossier (`AARModal`):**
   - Inspect **Overview**, **Individual (10 Provenance-Tracked Indicators)**, **Process vs Outcome 4-Quadrant Matrix**, **Team Coordination**, **Timeline**, **Comms**, **SA Probes**, **Diagnosis**, **Annotations** (author private instructor observations or remediations), **Adaptive History**, and **Export**.
   - **Export Formats (`EXPORT` Tab):**
     - **CSV Export** (`GET /api/aar/:id/csv`): Includes formula-injection escaping and schema/curriculum/adaptive provenance rows.
     - **JSON Export** (`GET /api/aar/:id/json`): Includes full provenance envelope + 64-hex `exportDigestSha256`.
     - **Printable Dossier** (`GET /api/aar/:id/print`): Opens offline `@media print` HTML report for browser **Print to PDF**.
