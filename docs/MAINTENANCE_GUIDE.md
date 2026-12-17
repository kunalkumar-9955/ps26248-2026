# PS 26248: Maintenance, Upgrade & Disaster Recovery Guide

**Application:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer  
**Release Version:** `1.15.0` (`Schema v8`)

---

## 1. Routine Operations & Monitoring Cadence

| Task | Frequency | Tool / Command | Verification Check |
| :--- | :--- | :--- | :--- |
| **Health & Readiness Check** | Before every training cohort | `node scripts/health-check.mjs` & `GET /readyz` | `ready: true`, `schemaVersion: 8` |
| **Online Database Backup** | Before/after each major exercise | UI **Backups** tab or `node scripts/backup-cli.mjs create "Daily"` | `status: VERIFIED` & SHA-256 recorded |
| **Audit Chain Integrity Check** | Weekly / Post-exercise | Admin UI **Verify Chain** (`GET /api/admin/audit/verify`) | `valid: true` (`0` mismatches/gaps) |
| **Off-Host WORM Audit Export** | Weekly / End-of-term | `GET /api/admin/audit/export` saved to read-only institutional media | Archive `headSeqNum`, `headHash`, `exportDigestSha256` |
| **Backup Cleanup & Hygiene** | Monthly | `node scripts/backup-cli.mjs cleanup` | Removes interrupted `*.tmp` files |

---

## 2. Structured Log Streams & Capacity Inspection

Logs emit structured single-line JSON entries (`timestamp`, `severity`, `component`, `eventType`, `correlationId`, redacted `details`) via `apps/sim-server/src/logger.ts`:
- **Capacity Telemetry:** Administrators inspect live WS socket counts, RAM RSS/Heap, active/paused/completed rooms, `lastRecovery` interrupted sessions, and DB WAL PRAGMAs directly in `AdminOpsModal` (`OVERVIEW` tab) or `GET /api/admin/capacity`.
- **Database Startup Pruning:** Server boot automatically cleans interrupted backups and prunes `idempotency_records` older than `48` hours (`pruneOldIdempotencyRecords(48)`).

---

## 3. Safe Upgrade & Schema Migration Procedure

PS 26248 executes sequential automatic migrations (`v1` -> `v8`) safely at startup inside `initDatabase()` (`apps/sim-server/src/db.ts`):
1. **Create Verified Pre-Upgrade Backup:**
   Run `node scripts/backup-cli.mjs create "Pre-Upgrade Snapshot"` and run `node scripts/backup-cli.mjs verify <filename.db>`. Store a copy offline alongside current binaries.
2. **Stop Server Gracefully:**
   Run `stop-server.sh` (`SIGTERM`) or `Ctrl+C` (NOT `kill -9`) so `gracefulShutdownFlush()` pauses active rooms cleanly with `0` lost ticks.
3. **Preserve `.env` and `data/` Directories:**
   Extract new `v1.15.0` application files (`dist/`, `public/`, `node_modules/`, `scripts/`) **without overwriting** `data/sim_trainer.db`, `data/backups/`, or `.env`.
4. **Boot & Confirm Schema Migration:**
   Run `node scripts/db-init.mjs` (or start `node dist/index.js`). Verify startup JSON confirms `"schemaVersion": 8` and `/api/admin/audit/verify` remains intact.

---

## 4. Rollback & Database Restore Instructions

### Database Restore (Same Schema v8)
1. Prefer stopping the server cleanly before running offline CLI restore (`stop-server.sh` / `stop-server.bat`), or execute verified live restore from `AdminOpsModal` (`BACKUPS` tab).
2. Verify target backup integrity before touching production data:
   ```bash
   node scripts/backup-cli.mjs verify ps26248-backup-<timestamp>.db
   ```
   Confirm `"checksumMatched": true` and `"integrityCheck": "ok"`.
3. Execute atomic restore (`--confirm` required; automatically captures `-pre-restore.db` safety backup first):
   ```bash
   node scripts/backup-cli.mjs restore ps26248-backup-<timestamp>.db --confirm
   ```
4. Restart server and require all connected users to re-authenticate cleanly (`auth_tokens` created after backup timestamp are rolled back cleanly).

### Application Software Rollback (If Upgrading Failed)
1. Stop server cleanly.
2. Restore previous release application files (`dist/`, `public/`, `node_modules/`).
3. Restore the matching pre-upgrade SQLite backup file taken in Section 3 Step 1 (`node scripts/backup-cli.mjs restore <pre-upgrade-backup>.db --confirm`) so older code never reads newer Schema v8 columns unexpectedly.
4. Start previous binary cleanly and confirm `/health` returns `200`.
