# PS 26248: AAR Metric Provenance & Historical Reproducibility

**Modules:** `apps/sim-server/src/aar_analytics.ts`, `apps/sim-server/src/routes/aar.ts`, `apps/sim-server/src/db.ts` (`aar_provenance`), `apps/web/src/components/AARModal.tsx`

---

## 1. Per-Metric Provenance Model (`MetricDetail`)

Every one of the 10 individual indicators returned by `AARAnalyticsService.computeIndividualMetrics()` includes explicit lineage fields rendered both in API responses/exports and `AARModal.tsx`:
- `calculationVersion`: `'ps26248-metrics-v2.1'`
- `sourceEventTypes`: underlying SQLite tables & simulation event categories (e.g., `['DECISIONS_TABLE', 'ORDER_ISSUED']`, `['MESSAGES_TABLE', 'COMM_MESSAGE_TRANSMITTED']`, `['PROBE_RESPONSES_TABLE', 'FREEZE_PROBE_ANSWERED']`)
- `sourceEventIds`: bounded list (`<= 50` IDs) of contributing database rows (`decisions`, `diagnoses`, `probes`, `messages`)
- `sourceRecordCount`: total contributing source row count
- `timeRange`: exact simulation tick span
- `missingDataTreatment`: explicit documentation explaining `UNAVAILABLE` handling (never zero-imputed or fabricated when denominators equal `0`)
- `scenarioVersion`, `curriculumId`, `curriculumVersion`, `adaptationPolicyVersion`

---

## 2. Session Dossier Provenance & Non-Mutation of Evidence

- **Frozen Provenance Envelope (`aar_provenance`):** Every instructor AAR evaluation persists a record keyed by `session_id` tracking `calculation_version` (`ps26248-aar-eval-v2.1`), `scenario_id`, `scenario_version`, `curriculum_id`, `curriculum_version`, `adaptation_policy_version`, `source_event_range` (`fromTick`, `toTick`, `persistedEventsCount`, `sessionEventDigestSha256`), and SHA-256 `digest_sha256`.
- **Annotation Separation:** Instructor notes live strictly inside `instructor_annotations`, completely decoupled from `sim_events`. Creating, editing, or deleting faculty annotations emits hash-chained audit events (`ANNOTATION_CREATED`, `ANNOTATION_UPDATED`, `ANNOTATION_DELETED`) while preserving identical historical telemetry hashes (`sessionEventDigestSha256`).
- **Historical Version Reproducibility:** `scenario_versions` and `curriculum_versions` store immutable JSON snapshots referenced by `sessions`, ensuring completed reports remain reproducible against the exact versions originally run even if instructors publish v2 drafts later.
