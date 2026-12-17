# PS 26248: Instructor Oversight, Explainability & Personalized Learning Feedback (Phase 11)

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Governance Model:** Human-in-the-Loop Command Oversight (`Instructor / White Cell Director / Admin`)

---

## 1. Instructor Authority & Oversight Controls

Automated intelligence never alters a live scenario autonomously without instructor consent or instructor-authorized baseline configuration:
- **Conservative Initialization:** New sessions start with `enabled = false` and `policyMode = 'STANDARD'`. If adaptive evaluation encounters missing data or errors, the engine continues seamlessly on the instructor-configured baseline.
- **Explicit Approval Workflow (`/api/adaptive/:sessionId/proposals/:eventId/review`):**
  - Rule engine outputs create `PENDING` proposal records containing previous vs. proposed difficulty, exact `triggeringEvidence[]` values & thresholds, `metricsSnapshot`, parameter diff (`affectedParameters`), reason, and `expectedEducationalBenefit`.
  - **Reject:** Persists `REJECTED` in `adaptation_events` and emits `ADAPTATION_REJECTED`; active difficulty and simulation parameters remain unchanged.
  - **Approve:** Persists `APPROVED`, updates live `SimulationEngine` parameters, writes `ADAPTATION_APPROVED` / `ADAPTATION_APPLIED` `sim_events`, persists a checkpoint `session_snapshots` row, and invalidates session replay cache.
- **Manual Override, Freeze & Reset:**
  - **Override (`/override`):** Allows instant authorized transition within `[minDifficulty..maxDifficulty]` with logged rationale (`MANUAL_OVERRIDE`). Out-of-bounds targets are rejected (`400`).
  - **Freeze (`/freeze`):** Halts new automatic proposals (`DIFFICULTY_FROZEN`) while keeping educational telemetry active.
  - **Reset (`/reset`):** Restores exact original published scenario baseline level & `baseline_profile_json` (`RESET_BASELINE`).

---

## 2. Role Isolation & Security Verification

- **Strict Route Enforcement:** Mutating endpoints (`PUT /config`, `POST /evaluate`, `POST /proposals/:id/review`, `POST /override`, `POST /freeze`, `POST /reset`, `POST /recommendations/:id/review`) enforce `MANAGE_ADAPTIVE` (`403` for trainees and observers) and `resolveSessionAccess` cross-room membership checks (`403` for outsiders).
- **Separated Dashboard Views:**
  - **Instructors / Directors / Admins** access policy toggles, custom tier parameters, pending proposals, bounded inject suggestions, all historical events (including rejected ones), and complete team metrics.
  - **Trainees** view only their active difficulty tier badge, educational hints, approved/applied adaptation transitions, own role objective progress, and personalized evidence-based feedback — never pending instructor injects, rejected proposals, or control buttons.

---

## 3. Evidence-Based Personalized Learning Feedback

Constructed strictly by `AdaptiveManager.getPersonalizedFeedback()` from real AAR records, decisions, diagnoses, probes, comms logs, and objective evaluations (`aiAssisted: false`):
- **Demonstrated Strengths & Unmet Objectives:** Exact `objectiveCode`, measured metric vs target threshold, and session evidence references.
- **Decision Patterns & Communication Improvement:** Order cadence, written rationale coverage, non-primary PACE usage vs primary-net drops, and diagnostic accuracy.
- **Confidence vs. Measured Correctness:** Computes quantitative calibration gap (`avgConfidencePct` vs `avgMeasuredCorrectnessPct`), explicitly advising skepticism on stale reports rather than psychological or clinical characterizations.
- **Recommended Next Packs:** Deterministically matches observed unmet objective categories to ready-to-use packs (`PACK-01`..`PACK-06`), bilingual in English (`en`) and Hindi (`hi`).
