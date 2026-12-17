# PS 26248: SQLite Database Backup & Recovery Guide

**Component:** `apps/sim-server/src/backup_manager.ts`, `src/db.ts`, `src/routes/admin.ts`, `scripts/backup-cli.mjs`  
**Storage Engine:** Node.js `node:sqlite` (`DatabaseSync` WAL + SQLite Online `backup()` API)

---

## 1. Consistent Online Backup Mechanism

PS 26248 does **not** use naive `fs.copyFileSync()` while SQLite WAL writes are active. Backups invoke SQLite's native online backup API (`sqlite.backup(sourceDb, tmpPath)` in `apps/sim-server/src/backup_manager.ts`), producing a self-consistent snapshot even while simulation ticks and HTTP transactions are active.

### Backup Creation Lifecycle
1. **Concurrency Guard:** `operationInProgress` prevents overlapping backup/restore executions.
2. **Orphan Cleanup:** Removes interrupted `*.tmp` and `*.restore-tmp` artifacts prior to staging.
3. **Timestamped Unique Naming:** `ps26248-backup-YYYYMMDD-HHMMSS-<6hex>.db` (or `*-pre-restore.db` for automatic safety snapshots), rejecting any collision rather than overwriting existing files.
4. **Temp-Stage & Atomic Promote:** Streams SQLite pages into `<filename>.tmp`, validates full integrity on the `.tmp` file first, and atomically calls `fs.renameSync(tmpPath, finalPath)`. Interrupted backups never appear as completed backups.
5. **Audit & History:** Inserts SHA-256 checksum, file size, and `schema_version` into `backup_history` and records `BACKUP_CREATED` in `audit_logs` + `logger.audit()`.
6. **Configurable Retention:** Applies `BACKUP_RETENTION_COUNT` (default `10`, range `1–1000`), pruning oldest manual backups cleanly while marking pruned records `PRUNED_RETENTION` in `backup_history`.

---

## 2. Integrity Verification (`verifyBackup` / `verifyBackupFile`)

Every backup undergoes a 5-stage verification prior to acceptance or restore:
1. **Path Traversal Protection:** Rejects any filename outside `/^ps26248-backup-[A-Za-z0-9_-]+\.db$/` or resolving outside `BACKUP_DIR`.
2. **SQLite Magic Header Check:** Reads initial 16 bytes to confirm `'SQLite format 3\0'` and minimum valid size (`>= 4096` bytes).
3. **SHA-256 Digest Verification:** Computes SHA-256 and compares against recorded `backup_history.sha256` (detects bit-rot or manual tampering).
4. **SQLite Engine Integrity Check:** Opens read-only (`{ readOnly: true }`) and runs `PRAGMA integrity_check;` requiring exact result `'ok'`.
5. **Schema & Application Table Validation:** Confirms presence of core tables (`users`, `sessions`, `sim_events`, `aar_reports`, `schema_migrations`, `custom_scenarios`, `decisions`, `rooms`) and verifies `1 <= schema_migrations <= LATEST_SCHEMA_VERSION (3)`.

---

## 3. Safe Restore & Migration Compatibility

Restoring replaces live operational data safely via `backupManager.restoreBackup(filename, actorUserId, { confirmRestore: true })`:
1. **Pre-Restore Validation:** Rejects corrupt, checksum-mismatched, unconfirmed (`confirmRestore !== true`), `:memory:`, or incompatible future schema backups **before** touching active timers or files.
2. **Automatic Safety Snapshot:** Captures a `*-pre-restore.db` backup of the current live database prior to stopping/replacing it.
3. **Graceful Timer & DB Quiescence:** Calls `sessionManager.stopAllTimers()`, checkpoints WAL (`PRAGMA wal_checkpoint(TRUNCATE)`), and closes the database (`closeDatabase()`).
4. **Rollback Slot & Atomic Swap:** Saves current live DB to `.rollback`, deletes stale `-wal`/`-shm` sidecars, stages validated backup via `.restore-tmp`, renames into live DB path, and calls `reopenDatabase()`.
5. **Forward Schema Migration:** `reopenDatabase()` executes `runMigrations()`, automatically upgrading restored Schema v1 or v2 backups cleanly to v3 (`LATEST_SCHEMA_VERSION`).
6. **Cache & Session Rehydration:** Clears `replayManager.clearCache()` and restores persisted sessions/AARs via `sessionManager.init()`. If an intermediate file step fails, `.rollback` restores automatically.

> [!NOTE]
> Restoring an older database snapshot restores the `auth_tokens` table to that point in time, invalidating bearer tokens issued after the snapshot was taken. Operators authenticate cleanly after restore.

---

## 4. Operator Interfaces (Admin Web UI, API & CLI)

- **Admin UI:** `AdminOpsModal.tsx` -> **SQLite Backup & Recovery** tab (restricted to `ADMIN` role; restore requires explicit checkbox confirmation).
- **HTTP API (`ADMIN` only):**
  - `GET /api/admin/backups`
  - `POST /api/admin/backups`
  - `POST /api/admin/backups/:filename/verify`
  - `POST /api/admin/backups/:filename/restore` (`{ "confirmRestore": true }`)
  - `DELETE /api/admin/backups/:filename`
- **Offline CLI (`deploy/ps26248-airgap/scripts/backup-cli.mjs`):**
  ```powershell
  node scripts/backup-cli.mjs create "Before Exercise Day 2"
  node scripts/backup-cli.mjs list
  node scripts/backup-cli.mjs verify ps26248-backup-20261207-120000-ab12cd.db
  node scripts/backup-cli.mjs restore ps26248-backup-20261207-120000-ab12cd.db --confirm
  node scripts/backup-cli.mjs cleanup
  ```

---

## 5. Automated Test Coverage

Verified in `apps/sim-server/tests/backup_recovery.test.ts` (5 tests) and `tests/deployment.test.ts`:
- Consistent online backup creation during active simulation + AAR persistence.
- Corrupt file rejection, SHA-256 tampering rejection, unconfirmed restore rejection, and path traversal block.
- Interrupted `.tmp` artifact cleanup.
- Full atomic restore preserving prior sessions, decisions, and AAR reports while rolling back post-backup mutations.
- Configurable `BACKUP_RETENTION_COUNT` pruning and forward schema migration (`v2 -> v3`) during restore.
