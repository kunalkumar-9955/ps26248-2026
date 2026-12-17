# PS 26248: Training Content Architecture & Persistence Model

**Phase:** 9 (Training Scenario Packs, Instructor Curriculum & Validation)  
**Packages:** `@ps26248/schema`, `@ps26248/engine`, `@ps26248/sim-server`, `@ps26248/web`  
**Database Schema Version:** `4` (`LATEST_SCHEMA_VERSION = 4` in `apps/sim-server/src/db.ts`)

---

## 1. Design Principles

1. **SQLite-Backed Persistence (Not Hardcoded UI Data):** All scenario pack configurations, exercises, learning objectives, role-scoped briefings, instructor curriculums, immutable published versions, recorded attempts, and per-objective evaluations are stored in SQLite tables and served dynamically over authenticated REST endpoints (`/api/training/*`).
2. **Version-Locked Provenance:** Every `TrainingExercise` links explicitly to a `scenario_id` and `scenario_version`; every `TrainingAttempt` persists the exact `scenario_version`, `curriculum_id`, `curriculum_version`, `aar_report_id`, and `scenario_config_hash` computed via SHA-256 across canonical scenario entities, comms, objectives, injects, probes, and degradation profile.
3. **Role-Based Information Containment:** Instructor guidance, `timedInjectsSummary`, facilitator debriefing prompts, and cross-role briefing inspection (`allRoleBriefings`) are strictly omitted when `viewer` is a Trainee or Observer (`briefingScope = ROLE_RESTRICTED:<ROLE>`). Ground truth remains blocked from non-director views.

---

## 2. Schema Contracts (`packages/schema/src/training.ts`)

| Type / Schema | Key Fields | Purpose |
| :--- | :--- | :--- |
| `TrainingDomain` | `DEGRADED_COMMUNICATION`, `CONFLICTING_INFORMATION`, `MULTI_DOMAIN_COORDINATION`, `COMMUNICATION_FAILURE`, `TIME_CRITICAL_DECISION`, `COMPOUND_DEGRADATION` | Categorizes cognitive decision-making challenges. |
| `LearningObjectiveSpec` | `id`, `code`, `title`, `description`, `category`, `targetRoles`, `metric`, `operator` (`>=` \| `<=`), `threshold`, `minSamples`, `weight`, `feedbackOnPass`, `feedbackOnFail` | Binds each learning objective to a deterministic observable evaluation rule. |
| `RoleBriefing` | `role`, `callsign`, `exercisePurpose`, `fictionalBackground`, `authorizedSituation`, `commsProcedures`, `exerciseRules`, `interfaceInstructions`, `reportingResponsibilities`, `initialInformationAvailable` | Pre-exercise operational order packet scoped strictly per tactical station. |
| `DecisionOpportunity` | `id`, `expectedTickWindow`, `title`, `prompt`, `keyConsiderations`, `expectedActions` | Instructor timeline touchpoints highlighting decision dilemmas. |
| `EvaluationCriterion` | `id`, `criterion`, `category`, `metric`, `passingThreshold`, `rubricWeight`, `description` | Transparent rubric specification matching objective thresholds. |
| `TrainingExercise` | Full training package metadata, `scenarioId`, `scenarioVersion`, `roleBriefings`, `learningObjectives`, `evaluationCriteria`, `instructorGuidance`, `debriefingQuestions`, `reflectionQuestions` | Canonical training exercise record integrated with the Scenario Library. |
| `Curriculum` | `id`, `title`, `status` (`DRAFT` \| `PUBLISHED` \| `ARCHIVED`), `currentVersion`, `publishedVersion`, ordered `exercises[]`, `intendedRoles`, `preExerciseInstructions`, `postAssessmentQuestions` | Multi-exercise structured training curriculum. |
| `ObjectiveEvaluation` | `attemptId`, `objectiveCode`, `status` (`ACHIEVED` \| `PARTIAL` \| `NOT_MET` \| `INSUFFICIENT_EVIDENCE`), `scorePct`, `measuredValue`, `thresholdValue`, `evidence[]`, `feedbackText` | Persisted evidence-backed result per participant per objective. |
| `TrainingAttempt` | `sessionId`, `userId`, `role`, `scenarioVersion`, `scenarioConfigHash`, `aarReportId`, `overallScore`, `objectivesMetCount`, `objectivesTotalCount`, `instructorReview`, `participantReflections` | Longitudinal record persisted across restarts and mapped to AAR. |

---

## 3. SQLite Migration v4 Schema (`apps/sim-server/src/db.ts`)

Migration v4 creates five dedicated tables plus contextual columns on `rooms` and `sessions`:

- **`training_exercises`**: Stores built-in scenario packs (`is_built_in_pack = 1`) and instructor-linked custom exercises (`is_built_in_pack = 0`), indexed on `scenario_id` and `domain`.
- **`curriculums`**: Stores active curriculum metadata (`status`, `current_version`, `published_version`) indexed on `status`.
- **`curriculum_versions`**: Append-only immutable snapshots of every published curriculum (`UNIQUE(curriculum_id, version)`). Direct `PUT` modifications return HTTP `403`.
- **`training_attempts`**: Tracks every completed session's per-participant outcome (`UNIQUE(session_id, user_id)`), foreign-keyed to `sessions(id) ON DELETE CASCADE`, recording `scenario_version`, `scenario_config_hash`, `aar_report_id`, `instructor_review_json`, and `participant_reflections_json`.
- **`objective_evaluations`**: Stores granular per-objective outcomes, measured strings, scores (`NULL` if insufficient evidence), and serialized `evidence_json` arrays referencing persisted `DECISION`, `MESSAGE`, `DIAGNOSIS`, `PROBE`, and `SIM_EVENT` IDs.
- **`rooms` & `sessions` extensions**: Added `curriculum_id`, `curriculum_version`, and `exercise_id` columns so launched multiplayer sessions automatically bind back to curriculum progression on completion.

---

## 4. API & UI Integration

- **Backend Manager:** `apps/sim-server/src/training_manager.ts` (`TrainingManager`) & HTTP router `apps/sim-server/src/routes/training.ts` mounted at `/api/training/*`.
- **Automatic Completion Pipeline:** `SessionManager.completeSession()` (`POST /api/sessions/:id/complete`) invokes `trainingManager.recordCompletionForSession()`, generating/caching the canonical `aar_reports` row first and persisting `training_attempts` + `objective_evaluations` atomically.
- **Role-Scoped Pre-Exercise Briefing Endpoint:** `GET /api/training/briefing/:targetId?sessionId=&roomId=` inspects server-verified session/room membership (`resolveSessionAccess` & `room_members`) to prevent cross-room leakage or client-side role spoofing.
- **Frontend Views:** `apps/web/src/components/TrainingHubModal.tsx`, `apps/web/src/components/CurriculumBuilderTab.tsx`, `apps/web/src/components/BriefingModal.tsx`, wired cleanly through `SimulationContext.tsx`, `Header.tsx`, `WhiteCellControls.tsx`, `RoomLobbyModal.tsx`, and `AARModal.tsx`.
