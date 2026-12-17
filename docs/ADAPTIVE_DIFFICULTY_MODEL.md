# PS 26248: Adaptive Difficulty Model & Parameters (Phase 11)

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Source of Truth:** `packages/schema/src/adaptive.ts` & `packages/engine/src/adaptive.ts`

---

## 1. Educational Difficulty Levels (`AdaptiveDifficultyLevel`)

Each tier maps explicit educational cognitive-load and communication-friction parameters onto the active session's `DegradationProfile`:

| Parameter | `BEGINNER` | `INTERMEDIATE` | `ADVANCED` | `EXPERT` | Educational Role |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **`informationAvailabilityPct`** | `95%` | `80%` | `60%` | `40%` | Fraction of telemetry feeds delivered without degradation masking |
| **`messageDelayMs`** | `500 ms` | `2,000 ms` | `4,500 ms` | `8,000 ms` | Base communication pipeline latency (`fixedMs`, `uniform` `0.6x..1.4x`) |
| **`messageLossProbability`** | `0.05` (5%) | `0.15` (15%) | `0.35` (35%) | `0.55` (55%) | Packet dropout rate (`degradationProfile.dropout.lossRate`) & RF jamming multiplier (`0.9x`) |
| **`informationStalenessWindowTicks`** | `120` | `60` | `30` | `15` | Tick horizon after which position tracks age into stale status |
| **`contradictionFrequency`** | `0.05` | `0.15` | `0.35` | `0.55` | Rate weighting discrepant / uncorroborated reporting injects |
| **`concurrentEventsLimit`** | `2` | `3` | `5` | `7` | Bounded upper concurrency cap for simultaneous operational anomalies |
| **`injectFrequencyIntervalTicks`** | `60` | `40` | `25` | `15` | Minimum spacing pacing for scheduled/recommended drills |
| **`timePressureMultiplier`** | `0.75×` | `1.0×` | `1.3×` | `1.6×` | Pacing tempo reference across scenario difficulty bands |
| **`scenarioComplexityScore`** | `2 / 10` | `5 / 10` | `8 / 10` | `10 / 10` | Summary complexity rating shown on Instructor/Trainee dashboards |
| **`guidanceLevel`** | `HIGH` | `MODERATE` | `LOW` | `MINIMAL` | Scaffolding & supportive operational hints density |

*(Corruption activates reliably at `ADVANCED` & `EXPERT`; spoofing activates at `EXPERT` or when `ADVANCED` carries `contradictionFrequency >= 0.35`, unless already enabled by the instructor's base scenario.)*

---

## 2. Scenario Preset Mapping & Custom Parameter Overrides

- **Baseline Initialization (`mapScenarioPresetToDifficulty`):**
  - Scenario preset `BASELINE` → `BEGINNER`
  - Scenario preset `CONTESTED` → `INTERMEDIATE`
  - Scenario preset `DENIED` → `ADVANCED`
- **Instructor Customization & Safe Clamping (`resolveDifficultyParameters`):**
  - Instructors can tune `messageDelayMs` (`0–30,000 ms`), `messageLossProbability` (`0.0–1.0`), `contradictionFrequency` (`0.0–1.0`), `timePressureMultiplier` (`0.5–2.5`), `informationAvailabilityPct` (`10–100%`), `informationStalenessWindowTicks` (`1–300`), and `concurrentEventsLimit` (`1–12`) per tier inside `session_adaptive_configs.custom_params_json`.
  - Parameter overrides apply strictly to the active session instance; historical sessions and immutable published `scenario_versions` remain untouched.
