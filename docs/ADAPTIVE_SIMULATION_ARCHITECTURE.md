# PS 26248: Adaptive Simulation Intelligence Architecture (Phase 11)

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Scope:** Deterministic Rule-Based Adaptive Engine, Instructor Oversight, SQLite Persistence, Replay Reconstruction & Evidence-Based Learning Feedback  
**AI Default Posture:** Disabled (`AI_ENABLED=false`); core platform operates 100% deterministically and offline without external providers.

---

## 1. End-to-End Component Topology

```text
  [@ps26248/schema] ── adaptive.ts (Difficulty Tiers, Policies, Metrics, Proposals, Inject Recs, Feedback)
         │
         ▼
  [@ps26248/engine] ── adaptive.ts (AdaptiveRuleEngine, AdaptiveInjectRecommender, DEFAULT_DIFFICULTY_LEVELS)
         │             engine.ts   (applyAdaptiveProfile, SerializedWorldSnapshot.adaptiveState)
         ▼
  [@ps26248/sim-server]
    ├─ db.ts               (Migration v6: adaptation_policy_versions, session_adaptive_configs,
    │                                     adaptation_events, adaptive_inject_recommendations)
    ├─ session_manager.ts  (onSessionTick hook executed cleanly outside tick calculation loop)
    ├─ adaptive_manager.ts (collectRealMetrics, evaluateSession, review/override/freeze/reset, getPersonalizedFeedback)
    ├─ replay_manager.ts   (reconstructs historical adaptiveState & degradationProfile per targetTick)
    ├─ routes/adaptive.ts  (/api/adaptive/* endpoints with RBAC & cross-room session isolation)
    └─ routes/aar.ts       (embeds adaptiveTelemetry + role-scoped personalizedFeedback in AAR dossiers)
         │
         ▼
  [@ps26248/web]
    ├─ AdaptiveEngineTab.tsx   (Instructor oversight console + Authorized Trainee progress/feedback view)
    ├─ ReplayTimelineBar.tsx   (Reconstructed historical difficulty & policy badge at scrubbed tick)
    ├─ AARModal.tsx            (Adaptive & Feedback tab showing history, calibration & recommended packs)
    └─ WhiteCellControls.tsx   (Quick navigation button into Adaptive Engine controls)
```

---

## 2. Database Schema & Persistence (`Migration v6`)

1. **`adaptation_policy_versions`**: Stores versioned adaptation policy definitions (`2026.11-DSSC-SUPPORTIVE-v1`, `2026.11-DSSC-RULE-v1`, `2026.11-DSSC-CHALLENGE-v1`).
2. **`session_adaptive_configs`**: Per-session runtime settings (`enabled`, `policy_mode`, `policy_version`, `baseline_level`, `current_level`, `min_difficulty`, `max_difficulty`, `frozen`, `custom_params_json`, `thresholds_json`, `baseline_profile_json`, `last_evaluated_tick`). Defaults conservatively (`enabled = 0`, `policy_mode = 'STANDARD'`).
3. **`adaptation_events`**: Append-friendly audit log of every `PROPOSED`, `APPROVED`, `REJECTED`, `APPLIED`, `SUPERSEDED`, `FREEZE`, `UNFREEZE`, and `RESET_BASELINE` event, storing full `triggering_evidence_json`, `metrics_json`, `affected_params_json`, `reason`, `expected_benefit`, actor ID, and reviewer metadata.
4. **`adaptive_inject_recommendations`**: Instructor-gated fictional inject suggestions alongside exact 4-point validation checks (`noDuplicateInject`, `validTiming`, `authorizedContent`, `withinScenarioBounds`).

---

## 3. Scenario Immutability, Snapshot Recovery & Replay Reconstruction

- **Zero Scenario Mutation:** `SimulationEngine` deep-clones inputs (`structuredClone`) on initialization. Runtime adaptive difficulty updates call `engine.applyAdaptiveProfile(...)` exclusively on the live session clone. Stored records in `custom_scenarios`, `scenario_versions`, and built-in scenario constants remain strictly unaltered.
- **Restart Recovery:** Because `session_adaptive_configs` and `adaptation_events` reside in WAL SQLite and `SerializedWorldSnapshot` persists `adaptiveState`, restarting the server preserves all adaptation configuration, pending/historical events, and effective difficulty across `reopenDatabase()`.
- **Deterministic Replay Reconstruction (`ReplayManager`):** When seeking to any `targetTick`, `getOrReconstructSnapshot` restores the nearest prior snapshot (`<= targetTick`) and deterministically replays all approved/applied `adaptation_events` (`MANUAL_OVERRIDE`, `STEP_*`, `FREEZE`, `UNFREEZE`, `RESET_BASELINE`) between the snapshot tick and `targetTick`, clearing per-session caches whenever an instructor applies or resets difficulty.

---

## 4. Performance & Non-Blocking Guarantees

- **Bounded Tick Separation:** `SessionManager` notifies `onSessionTick` listeners after stepping engine physics; `AdaptiveManager` checks SQLite flags only once every `5` ticks when `enabled = 1 && frozen = 0` and respects `evaluationCooldownTicks` (`15` ticks default).
- **Zero Impact on Tick Budget:** Automated `performance.test.ts` benchmarks confirmed **1,000 ticks** on a 100×100 / 50-unit scenario execute in **124.81 ms** (`AvgTick = 0.125 ms`) and **100 replay seeks** in **1213.81 ms**, cleanly maintaining non-blocking execution targets.
