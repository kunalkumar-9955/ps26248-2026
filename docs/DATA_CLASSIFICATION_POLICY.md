# PS 26248: Data Classification Policy

**Document ID:** PS26248-GOV-01  
**Effective Schema:** SQLite Schema v8 (`packages/schema/src/governance.ts`, `DATA_CLASSIFICATION_CATALOG`, `GET /api/admin/classification`)  
**Institution:** Defence Services Staff College (DSSC), Wellington

---

## 1. Purpose & Non-Blanket Principle

This policy defines 5 operational sensitivity tiers matched to PS 26248 data flows. Categories distinguish ordinary reference materials from role-isolated exercise records and authentication secrets rather than labeling all rows uniformly sensitive.

## 2. Classification Tiers & Applied Mapping

| Tier | Description | Applied Application Assets | Access & Handling Rule |
| :--- | :--- | :--- | :--- |
| **PUBLIC** | Safe non-confidential telemetry & UI assets | `/health` operational probe, static i18n text, documented policy metadata | Accessible locally over LAN without secret disclosure; zero external CDN links. |
| **INTERNAL** | Institutional training catalog & officer functional rosters | `USER_PROFILES` (`username`, `displayName`, `rank`, functional role; never `password_hash`/`salt`), `SCENARIO_CONFIGS`, published curriculum syllabus views | Accessible to authenticated PS 26248 users according to role scope (`custom_scenarios` / `curriculums` exclude pre-exercise ground truth for trainees). |
| **RESTRICTED** | Evaluative trainee records & audit logs | `TRAINING_RECORDS` (evaluations, reflections), `PARTICIPANT_BELIEF_STATES`, `COMM_RECORDS`, `AAR_REPORTS`, `AUDIT_LOGS` | Trainees view only own-role records cleanly; cross-room queries return `403` and emit failure audit logs. `AUDIT_LOGS` accessible read-only strictly by `ADMIN`. |
| **INSTRUCTOR_ONLY** | Pedagogical answer keys & simulation truth | `GROUND_TRUTH_STATE` (`sim_events`, `injects`, `groundTruth` WS snapshots), `INSTRUCTOR_ANNOTATIONS`, scheduled SAGAT probe answers, `teachingNotes` | Strictly withheld from Trainees, Observers, and non-instructor Administrators across API & WebSocket paths. |
| **SYSTEM_SENSITIVE** | Cryptographic & host operations state | `AUTH_SECRETS` (`users.password_hash`, `users.salt`, hashed `auth_tokens`), `SYSTEM_CONFIG` (`retention_policies`, `retention_holds`, `.db` backups) | Authentication hashes never leave process memory (`[REDACTED]`); operational retention & backups restricted to `ADMIN` with confirmation & checksums. |

## 3. Enforcement in Code

- Defined canonically in [governance.ts](file:///e:/ps26248-2026/packages/schema/src/governance.ts).
- Enforced server-side via [middleware.ts](file:///e:/ps26248-2026/apps/sim-server/src/auth/middleware.ts), [permissions.ts](file:///e:/ps26248-2026/apps/sim-server/src/auth/permissions.ts), [aar.ts](file:///e:/ps26248-2026/apps/sim-server/src/routes/aar.ts), [replay.ts](file:///e:/ps26248-2026/apps/sim-server/src/routes/replay.ts), [admin.ts](file:///e:/ps26248-2026/apps/sim-server/src/routes/admin.ts), and [logger.ts](file:///e:/ps26248-2026/apps/sim-server/src/logger.ts) (`sanitizeLogData`).
- Exported files stamp HTTP classification headers (`X-PS26248-Classification`) and banner headers inside CSV, JSON, and Print/PDF outputs.
