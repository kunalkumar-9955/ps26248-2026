# PS 26248: Deterministic Adaptation Rules, Thresholds & Inject Validation (Phase 11)

**Implementation:** `AdaptiveRuleEngine.evaluate()` & `AdaptiveInjectRecommender.recommend()` (`packages/engine/src/adaptive.ts`)  
**Policy Version Default:** `2026.11-DSSC-RULE-v1`

---

## 1. Real Evidence Signals & Missing-Data Discipline

`AdaptiveManager.collectRealMetrics()` extracts performance indicators solely from persisted SQLite tables (`decisions`, `diagnoses`, `probe_responses`, `messages`, `injects`, `objective_evaluations`) and live `commGraph` link states. **Missing metrics stay `null` and never increment struggle or competence counters:**

- **`avgDecisionLatencyMs`**: Mean explicit decision latency (or probe `responseTimeMs` when decisions omit explicit timing). `null` if zero latency records.
- **`diagnosisAccuracy`**: Correct diagnoses / total diagnoses submitted. `null` if `totalDiagnosesCount === 0`.
- **`confidenceCalibrationGap`**: Mean `|confidence - informationQuality|` across decisions (`null` when `< 2` decisions).
- **`sagatAccuracyAvg`**: Mean SAGAT freeze-probe score (`null` if zero responses).
- **`commReliabilityPct`**: Percentage of `commLinks` currently `UP` (or `DELIVERED` message ratio; `null` if unavailable).
- **`coordinationMessagesCount`**: Non-White-Cell cross-role messages sent (`fromRole !== toRole`).
- **`contradictionRecognitionRate`**: Decisions referencing contradiction/conflict/verification relative to conflict inputs (`null` if zero conflict context).
- **`learningObjectivesMetRatio`**: Completed objectives / total scenario objectives (`null` if `0` objectives).
- **`unresolvedDecisionsCount`**: Pending transmissions awaiting delivery.

---

## 2. Explicit Thresholds (`DEFAULT_ADAPTIVE_THRESHOLDS`)

| Signal Category | Metric Key | Default Threshold | Educational Justification |
| :--- | :--- | :--- | :--- |
| **Struggle** | `avgDecisionLatencyMs` | `>= 45,000 ms` (45s) | Prolonged hesitation signals cognitive saturation under friction |
| **Struggle** | `diagnosisAccuracy` | `<= 0.50` (50%) | Repeated misattribution between jamming, cyber, and hardware issues |
| **Struggle** | `confidenceCalibrationGap` | `>= 0.25` (25 pts) | Repeated mismatch between certainty claims and actual evidence quality |
| **Struggle** | `sagatAccuracyAvg` | `<= 0.50` (50%) | Breakdown in situational picture recall across freeze probes |
| **Struggle** | `commReliabilityPct` | `<= 45%` & `0` peer msgs | Unmitigated link outage without attempting peer PACE coordination |
| **Struggle** | `unresolvedDecisionsCount` | `>= 2` | Accumulation of stalled/pending communications |
| **Competence** | `avgDecisionLatencyMs` | `<= 30,000 ms` (3-sample / `>=2` dec) | Timely command decision cadence |
| **Competence** | `diagnosisAccuracy` | `>= 0.75` (75%) | Accurate root-cause identification of communication failures |
| **Competence** | `confidenceCalibrationGap` | `<= 0.15` (15 pts) | Realistic uncertainty calibration against report quality |
| **Competence** | `sagatAccuracyAvg` | `>= 0.75` (75%) | High perception/comprehension accuracy under degraded feeds |
| **Competence** | `coordinationMessagesCount` | `>= 2` peer messages | Horizontal cross-domain information sharing |
| **Competence** | `learningObjectivesMetRatio` | `>= 0.60` (60%) | Sustained progress across mission learning criteria |

---

## 3. Policy Execution Rules & Safeguards

1. **No Single-Failure Punishment:** `totalDecisionsCount + totalDiagnosesCount + totalProbesCount` must meet `minEvidenceEventsBeforeAdapt >= 2`. A single failed action never proposes a step-down.
2. **Oversight Gates:** Skips cleanly when `enabled === false` (`ADAPTIVE_DISABLED`), `frozen === true` (`DIFFICULTY_FROZEN`), a `PENDING` proposal already awaits review (`PENDING_PROPOSAL_AWAITING_REVIEW`), or within `evaluationCooldownTicks` (`15` ticks default).
3. **`STANDARD` Mode:** Logs telemetry transparently while emitting zero automatic transitions (`STANDARD_MODE_MAINTAINED`).
4. **`SUPPORTIVE` Mode:** Requires **`>= struggleMinSignals` (`2`)** corroborating struggle signals to propose a 1-step decrease (`STEP_DOWN_SUPPORT`) clamped by `minDifficulty`. Emits constructive guidance hints immediately even if at minimum floor or awaiting review.
5. **`CHALLENGE` Mode:** Requires **zero (`0`) struggle signals**, **`>= competenceMinSignals` (`3`)** competence signals, and `timeRemainingTicks >= 20` to propose a 1-step increase (`STEP_UP_CHALLENGE`) clamped by `maxDifficulty`.
6. **Policy-Switch Cleanup:** Switching `policyMode` or disabling the adaptive engine supersedes stale `PENDING` proposals cleanly (`SUPERSEDED`) so previous policy states never wedge new oversight policies.

---

## 4. Bounded Inject Recommendations (`AdaptiveInjectRecommender`)

Candidate injects (`PACE_FAILURE`, `CONTRADICTION`, `JAM_BURST`) run strictly when `enabled && !frozen` and are discarded unless **all 4 boundary checks** pass:
1. **`noDuplicateInject`**: Rejects identical inject types within `+/-15` ticks of existing injects.
2. **`validTiming`**: Ensures `tickRecommended > currentTick` and `tickRecommended < maxDurationTicks - 10`.
3. **`authorizedContent`**: Validates against `InjectTypeSchema` and verified label/description constraints.
4. **`withinScenarioBounds`**: Verifies `targetLinkId` / `targetEntityId` belongs to the session's scenario graph (`scenario.commLinks` / `scenario.entities`), waiting for explicit instructor approval (`PENDING`) before execution.
