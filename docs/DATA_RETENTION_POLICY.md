# PS 26248: Data Retention & Lifecycle Policy

**Document ID:** PS26248-GOV-02  
**Modules:** `apps/sim-server/src/retention_manager.ts`, `apps/sim-server/src/db.ts` (Migration v8: `retention_policies`, `retention_holds`), `apps/sim-server/src/routes/admin.ts`

---

## 1. Default Retention Schedule (`auto_purge_enabled = 0`)

No destructive lifecycle deletion executes automatically. Every purge requires an authorized `ADMIN` dry-run preview (`POST /api/admin/retention/preview`), active-hold clearance, and explicit typed confirmation (`confirmExecute: true`, `confirmationPhrase: "CONFIRM RETENTION PURGE"`).

| Category | Default Days | Legal / Institutional Hold | Lifecycle Rules & Safeguards |
| :--- | :---: | :---: | :--- |
| **`audit_logs`** | **2,555** (~7 yrs) | **LOCKED (`legal_hold = 1`)** | Minimum policy floor `365` days; legal hold cannot be lowered via policy edits and destructive audit purge is blocked (`RETENTION_PURGE_BLOCKED`). |
| **`completed_sessions`** | **365** | Configurable / Per-Session Hold | Deletes only `COMPLETED` exercises older than threshold and not blocked by `SESSION` or `AAR` holds. Cascades cleanly across child tables while setting `rooms.session_id = NULL`. |
| **`sim_events`** | **180** | Respects `SESSION` Holds | Cleans historical raw event rows for expired `COMPLETED` sessions while preserving cached `aar_reports` & metadata. |
| **`session_snapshots`** | **180** | Respects `SESSION` Holds | Cleans high-volume replay snapshots on expired unheld `COMPLETED` sessions. |
| **`aar_reports`** | **1,095** | Respects `AAR` & `SESSION` Holds | Removes cached AAR blobs only on expired unheld exercises. |
| **`backups`** | **90** | Respects `BACKUP` Holds | Deletes expired `.db` snapshots only when `eligible > 1` so at least 1 recovery backup always remains on disk; also bounded by `BACKUP_RETENTION_COUNT` (`10` default). |
| **`inactive_users`** | **365** | Permanent Attribution Lock | Deactivated user profiles (`is_active = 0`) remain persisted without row deletion so foreign/attribution history in `audit_logs`, `decisions`, and `aar_reports` remains intact. |
| **Exported Files / Idempotency** | `48h` (idempotency keys) | N/A | Export files stream via browser attachment downloads (`GET /export`); temporary `idempotency_records > 48h` prune safely on startup via `pruneOldIdempotencyRecords(48)`. |

---

## 2. Failed Migration & Recovery Runbook

1. Prior to running any live upgrade or destructive retention maintenance, run a verified SQLite online backup (`POST /api/admin/backups` or `deploy/ps26248-airgap/scripts/db-backup.mjs`).
2. Schema migrations (`v1`–`v8`) wrap destructive DDL swaps (`audit_logs -> audit_logs_v8`) in explicit `BEGIN IMMEDIATE ... COMMIT` transactions with automatic `ROLLBACK` on error, leaving existing training data untouched.
3. If an unrecoverable host failure interrupts an external database operation, restore cleanly from the verified `.db` checkpoint via `POST /api/admin/backups/:filename/restore` (`confirmRestore: true`) or `restore-backup`, which takes a mandatory pre-restore safety snapshot before swapping live storage.
4. Run `PRAGMA integrity_check` + `PRAGMA foreign_key_check` (`GET /api/admin/overview` -> `databaseIntegrity`) and `GET /api/admin/audit/verify` immediately after recovery.
