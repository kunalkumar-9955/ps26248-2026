# PS 26248: Database Recovery, Integrity & Persistence Report

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Database Engine:** Built-in Node.js `node:sqlite` (`DatabaseSync`) in `WAL` mode, `Schema Version 8`  
**Core Modules:** `apps/sim-server/src/db.ts`, `backup_manager.ts`, `session_manager.ts`, `deploy/ps26248-airgap/scripts/{db-init,backup-cli}.mjs`

---

## 1. Concurrency Configuration & Additive Schema Compatibility

- **SQLite Pragmas Verified Live (`phase12-load-runner.mjs`):**
  - `journal_mode = wal`
  - `synchronous = 1` (`NORMAL`)
  - `busy_timeout = 8000` (`8s` wait on transient write locks)
  - `cache_size = -16000` (`~16 MB` RAM page cache)
  - `foreign_keys = ON`
- **Schema Version `8` + Additive Columns (`db.ts`):**
  - Forward migrations `v1 -> v8` initialize all tables cleanly via `initDatabase()` and `scripts/db-init.mjs` (`schemaVersion: 8`, `migrationsApplied: 8`, `seededUsers: 8`).
  - Idempotent additive columns (`messages.expires_at_tick`, `messages.acknowledged_at`, `messages.acknowledged_by`, `sessions.emcon_mode`) alter legacy tables cleanly on startup without bumping breaking schema version constraints.

---

## 2. Online Backup, Verification & Safe Restore Architecture

1. **Online Snapshot Consistency:** `backup_manager.ts` creates SQLite-consistent snapshots using SQLite's online backup/staging API (`VACUUM INTO` / `.tmp` atomic stage -> verify -> `renameSync`), avoiding torn copies while live WAL ticks are running.
2. **Pre-Restore Validation:** Rejects non-matching backup filenames (path traversal protection), truncated files (`< 4096` bytes), bad SQLite headers, SHA-256 checksum mismatches, `PRAGMA integrity_check !== 'ok'`, missing core tables, or incompatible schemas **before** closing live connections.
3. **Rollback Protection (`*-pre-restore.db` & `.rollback`):** Captures an automatic safety snapshot before stopping active timers, truncating WAL, atomically swapping the validated database file, and re-running `reopenDatabase()` + `runMigrations()` + `sessionManager.init()`.
4. **Session Restart Recovery (`session_manager.ts`):** On server restart, `init()` reloads sessions (`RUNNING` sessions recovered safely cleanly to `PAUSED` while preserving tick state), restores `emcon_mode`, restores highest persisted event sequence into `nextServerSeq`, and cleans up interrupted `.tmp`/`.restoring` backup files.

---

## 3. Observed Recovery & Backup Verification Results

- **`apps/sim-server/tests/backup_recovery.test.ts` (`5/5` PASS):** Verified live online backup creation during active simulation, corrupt/tamper/unconfirmed restore rejection, interrupted `.tmp` artifact cleanup, full restore preserving sessions/decisions/AARs, retention pruning, and forward migration upgrades.
- **`apps/sim-server/tests/master_audit_verification.test.ts` (`3/3` PASS):** Verified persisted snapshot writes on `pauseSession()` and `stepSession()`, server restart recovery (`emcon_mode` & `nextServerSeq`), plus programmatic `backupManager.restoreBackup()` integrity.
- **`apps/sim-server/tests/phase14_acceptance_e2e.test.ts` & `deployment.test.ts`:** Verified clean restore of completed curriculum/scenario exercises into an isolated target database (`isolated_restore_env.db`) preserving AAR provenance and SHA-256 audit hash-chain continuity.
- **Live Server CLI Test While `http://127.0.0.1:3001` Was Active (`deploy/ps26248-airgap`):**
  - `node deploy/ps26248-airgap/scripts/backup-cli.mjs create "Phase16_PostLiveAcceptance"` -> Created `ps26248-backup-20261217-122546-340268.db` (`4,009,984` bytes, status `VERIFIED`, SHA-256 `f7709c567baee8a9b1fec9615f9a0355b01be7fc9c296f133d0cb85559dcf401`).
  - `node deploy/ps26248-airgap/scripts/backup-cli.mjs verify ps26248-backup-20261217-122546-340268.db` -> `valid: true`, `checksumMatched: true`, `integrityCheck: "ok"`, `compatibleSchema: true` (`Schema v8`), `missingTables: []`, `tableCounts: { users: 8, custom_scenarios: 6, rooms: 2, sessions: 3, sim_events: 40, decisions: 2, aar_reports: 3 }`.
