# PS 26248: Role-Based Access Control Matrix (Phase 13 Verified)

**Modules:** `apps/sim-server/src/auth/permissions.ts`, `apps/sim-server/src/auth/middleware.ts`, `apps/sim-server/src/aar_analytics.ts`, `apps/sim-server/src/routes/`

| Resource / Action | `TRAINEE` | `OBSERVER` | `INSTRUCTOR` / `WHITE_CELL_DIRECTOR` | `ADMIN` (Least Privilege) | Server Isolation Enforcement |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Own Profile Correction** (`PATCH /api/auth/me/profile`) | Own `displayName`, `rank`, `preferredLang` only | Own only | Own only | Own + `/api/admin/users/:id` | Blocks `systemRole`/`defaultRole` self-escalation (`403`). |
| **Create / Manage User Accounts & Retention** (`/api/admin/users`, `/retention`) | `403` | `403` | `403` | Full (`ADMIN`) | `enforcePermission(user, 'VIEW_ADMIN_OPS')` |
| **Audit Search, Verify & Export** (`/api/admin/audit*`) | `403` | `403` | `403` | Read / Verify / Export only (`PUT/PATCH/DELETE` -> `403`) | Strictly append-only; unauthorized modification logged (`AUDIT_MODIFICATION_BLOCKED`). |
| **SQLite Backups & System Overview** (`/api/admin/backups`, `/overview`) | `403` | `403` | `403` | Full (`ADMIN`) | Strict `ADMIN` gate + confirmation required for restore. |
| **Create / Manage Scenarios** (`/api/scenarios*`) | Read redacted overview only | Read overview only | Full (`INSTRUCTOR`) | Catalog / Export / Import (`MANAGE_SCENARIOS`) | Trainees never receive pre-exercise hostile forces or hidden probe keys. |
| **Curriculums & Pre-Exercise Briefings** (`/api/training/*`) | Published only; own role briefing; no `instructorGuidance` | Read-only non-instructor | Full drafts/versions/reviews | Catalog read (`MANAGE_CURRICULUM` authoring); NO trainee individual history/guidance override | `getTrainingHistory` forbids `ADMIN` from pulling arbitrary trainee scorecards (`403`). |
| **Live Simulation State & Orders** (`ws.ts`, `/api/decisions`, `/messages`) | Own room & assigned role ONLY | Read-only scoped summary; cannot act (`403`) | Authorized room sessions + Ground Truth + Injects (`TRIGGER_INJECT`) | Denied tactical Ground Truth & injects (`403` unless room member) | Room/session binding via DB (`rooms`, `room_members`); non-members -> `403`. |
| **Historical Replay** (`/api/replay/:sessionId/*`) | Own assigned role ONLY (`groundTruth` stripped) | Summary/assigned role ONLY | Full multi-perspective + `events` + Ground Truth (scoped to authorized room) | Denied session replay telemetry unless enrolled participant (`403`) | Cross-instructor / cross-room queries return `403` and emit `CROSS_ROOM_ACCESS_DENIED`. |
| **After-Action Review & Exports** (`/api/aar/:sessionId*`) | Own role dossier & `groundTruth` redacted | Session summary only; no individual metrics | Full cohort AAR, annotations & JSON/CSV/Print exports | Denied non-member tactical AARs (`403`) | Trainee cross-role (`individual/OTHER_ROLE`) -> `403` + `PERMISSION_DENIED`. |
