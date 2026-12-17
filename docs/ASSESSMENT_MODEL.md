# PS 26248: Evidence-Backed Objective Evaluation & Assessment Model

**Evaluator Engine:** `TrainingManager.evaluateSingleObjective()` & `TrainingManager.recordCompletionForSession()` (`apps/sim-server/src/training_manager.ts`)  
**AAR Linkage:** Coupled directly to `AARAnalyticsService` (`apps/sim-server/src/aar_analytics.ts`) and persisted `aar_reports` (`aar-<sessionId>`).

---

## 1. Non-Fabrication & Determinism Guarantee

Objectives are **never** marked achieved via UI button clicks, default pass values, or mock heuristics. Every `ObjectiveEvaluation` row is computed strictly from persisted simulation logs (`decisions`, `messages`, `diagnoses`, `probe_responses`, `injects`, `sim_events`, and `AARAnalyticsService` telemetry).

When a role/participant has insufficient samples (`measuredNum === null` or fewer than `minSamples` where metrics cannot be derived — such as zero submitted SAGAT probes or no outage fault + no diagnoses), status is explicitly recorded as **`INSUFFICIENT_EVIDENCE`** with `scorePct: null`.

---

## 2. Measurable Learning Objective Metrics (`EvaluationMetricType`)

| Metric Key | Evidence Sources | Computation Logic | Evidence Items Attached |
| :--- | :--- | :--- | :--- |
| `RATIONALE_DEPTH_COUNT` | `decisions` | Counts orders with `rationale.trim().length >= 12` (`scorePct = min(100, round(count/threshold * 100))`). | `DECISION` ID + tick + truncated rationale |
| `PACE_FALLBACK_USAGE` | `messages` + `PACE_SWITCHED` events | Counts non-`PRIMARY` transmissions (`ALTERNATE`, `CONTINGENCY`, `EMERGENCY`) plus `PACE_SWITCHED` sim events. | `MESSAGE` ID + tick + PACE tier + delivery status |
| `CROSS_ROLE_COORDINATION_COUNT` | `messages` | Distinct peer `to_role` recipients contacted (excluding self). | `MESSAGE` ID + tick + target role + tier |
| `DIAGNOSIS_ACCURACY` | `diagnoses` + `injects` + comm degradation events | Fraction of verified accurate fault diagnoses (`isCorrect`). Returns `null`/`INSUFFICIENT_EVIDENCE` if no fault occurred and 0 diagnoses submitted. | `DIAGNOSIS` ID + cause + `VERIFIED`/`INCORRECT` |
| `CONTRADICTION_RECOGNITION_RATE` | `decisions` + `messages` | Ratio of orders tagging `CONFLICTING_REPORTS`, matching contradiction/verification patterns, or calibrated low-confidence (`<= 0.7`) plus verification messages. | `DECISION` / `MESSAGE` verification items |
| `STALE_DECISION_CARE` | `decisions` | Examines orders under aged intel (`informationAgeSecs >= 6` or stale markers) where confidence `<= 0.78` or staleness acknowledged cleanly. | `DECISION` ID + info age + confidence |
| `CALIBRATION_ACCURACY` | `AARAnalyticsService.CONFIDENCE_VS_CORRECTNESS` / `decisions` | `1 - avg(|confidence - informationQuality|)` alignment score. | `DECISION` ID + confidence + info quality |
| `UNCERTAINTY_COMM_RATE` | `messages` + `decisions` | Fraction of transmissions/orders referencing uncertainty markers (`UNCERTAINTY_RE`) or explicit sub-0.85 confidence. | `MESSAGE` uncertainty quotes + ticks |
| `SAGAT_ACCURACY_AVG` | `probe_responses` | Mean normalized accuracy score across answered SAGAT freeze probes. `INSUFFICIENT_EVIDENCE` if 0 probes answered. | `PROBE` ID + Endsley level + score % |
| `DECISION_LATENCY_MAX_SECS` | `AARAnalyticsService.DECISION_LATENCY` / `decisions` | Evaluates mean decision latency (`<= threshold` -> 100%; degraded proportionally above threshold). | `DECISION` ID + tick + latency seconds |
| `OBJECTIVE_COMPLETION_RATIO` | `AARAnalyticsService.getSessionOutcomeTelemetry()` | Ratio of engine tactical `objectivesCompleted / totalObjectives`. | `SIM_EVENT` (`OBJECTIVE_COMPLETED`) records |

### Objective Status Classification Rules
- **`INSUFFICIENT_EVIDENCE`:** `measuredNum === null`, or (`sampleCount < lo.minSamples && scorePct === null`), or at `tick === 0` with insufficient samples.
- **`ACHIEVED`:** Satisfies `lo.operator` (`>=` or `<=`) against `lo.threshold`.
- **`PARTIAL`:** Fails threshold cleanly with `scorePct >= 40`.
- **`NOT_MET`:** Fails threshold cleanly with `scorePct < 40`.

---

## 3. Post-Exercise Assessment, AAR Linkage & Reviews

1. **Assessment Retrieval (`GET /api/training/assessment/:sessionId`):**
   - Calls `recordCompletionForSession(sessionId)` to verify both `aar_reports` (`aar-<sessionId>`) and `training_attempts` / `objective_evaluations` exist.
   - Trainees see ONLY their own attempt (`userId === viewer.id || role === effectiveRole`), without staff `debriefingQuestions`.
   - `OBSERVER` accounts see session-level AAR summaries only; individual trainee `objectiveEvaluations`, `participantReflections`, and `recommendations` arrays are redacted.
2. **Evidence-Derived Recommendations:** Generated automatically from `NOT_MET` / `PARTIAL` evaluations citing exact objective codes and feedback rules (never hardcoded generic boilerplate).
3. **Instructor Review & Readiness Sign-Off (`PUT /api/training/attempts/:attemptId/review`):**
   - Strictly restricted via `REVIEW_TRAINING` RBAC to `INSTRUCTOR` / `ADMIN` (`WHITE_CELL_DIRECTOR`). Trainees receive HTTP `403`.
   - Records `feedback`, `reviewedBy`, `reviewedAt`, and `readinessStatus` (`QUALIFIED` | `QUALIFIED_WITH_NOTES` | `REMEDIATION_REQUIRED`).
4. **Participant Reflections (`PUT /api/training/attempts/:attemptId/reflection`):**
   - Protected by strict ownership check (`row.user_id === user.id`, returning `403` for any cross-user attempt) and `SUBMIT_REFLECTION` permission (`OBSERVER` excluded).

---

## 4. Training History & Version-Aware Attempt Comparison

- **Longitudinal Persistence (`GET /api/training/history`):** Aggregates `completedExercisesCount`, `totalAttemptsCount`, `curriculumProgress` (`completedCount / totalExercises`), `objectiveProgress` mastery by `ObjectiveCategory`, and session-grouped `teamHistory` linking directly to `aarReportId`.
- **Version-Aware Comparison (`GET /api/training/history/compare?attemptA=&attemptB=`):**
  - Checks `scenario_id`, `scenario_version`, `scenario_config_hash`, `curriculum_version`, and assigned `role`.
  - Sets `compatibleForDirectComparison: false` and emits an explicit `compatibilityWarning` whenever scenario ID, version, or configuration hash differs so instructors and trainees interpret score deltas accurately in context.
