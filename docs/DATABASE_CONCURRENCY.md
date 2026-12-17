# PS 26248: SQLite Database Concurrency & Persistence Design

**Modules:** `apps/sim-server/src/db.ts`, `apps/sim-server/src/session_manager.ts`, `apps/sim-server/src/backup_manager.ts`  
**Schema Version:** `7` (`idempotency_and_ha_recovery`)

---

## 1. Concurrency Pragmas & Tuning (`initDatabase`)

When opened against file-backed storage, `apps/sim-server/src/db.ts` executes explicit concurrency and page-cache settings immediately upon connection open:

- `PRAGMA journal_mode = WAL;` — Enables concurrent readers alongside serialized single-process writers.
- `PRAGMA synchronous = NORMAL;` — Balances WAL crash durability with low per-tick commit latency (~`0.05 ms` indexed queries observed under 50-user load).
- `PRAGMA busy_timeout = 8000;` — Allows transient write locks (e.g., online backups overlapping tick flushes) up to 8 seconds inside SQLite before surfacing `SQLITE_BUSY`.
- `PRAGMA cache_size = -16000;` — Allocates ~16 MB in-process page cache (`8x` baseline `-2000`) to keep replay seeking and AAR compilation memory-resident.
- `PRAGMA temp_store = MEMORY;` — Stores temporary sort/join structures in memory.
- `PRAGMA wal_autocheckpoint = 1000;` — Bounds WAL log growth cleanly during continuous runs.
- `PRAGMA foreign_keys = ON;` — Enforces referential integrity across all 7 schema migrations.

---

## 2. Schema Migration v7 (`idempotency_records`) & Retry Wrapper

- **`idempotency_records` Table:** Primary key `(session_id, endpoint, idempotency_key)` indexed on `created_at` (`idx_idemp_created_at`) stores serialized response payloads across `DECISION`, `MESSAGE`, and room mutation retries so duplicate HTTP/WS deliveries across server restarts or client reconnects return cached results without duplicating `decisions` or `messages` rows.
- **Automated Retention Cleanup:** `pruneOldIdempotencyRecords(48)` runs on startup (`apps/sim-server/src/index.ts`), removes entries older than 48 hours, and reports the pruned count in `RecoverySummary`.
- **Transient Lock Retry (`withSqliteRetry`):** Helper in `apps/sim-server/src/db.ts` retries transient `SQLITE_BUSY` / `SQLITE_LOCKED` / `database is locked` synchronous driver exceptions up to configurable max attempts (`3` default) on transactionally batched simulation writes (`flushEventsBatch`, `saveSnapshot`, decision/message writes).

---

## 3. Non-Blocking Online Backups & Contentions

- `backup_manager.ts` creates atomic snapshots using `VACUUM INTO` rather than raw file copy so backups succeed consistently even while active simulation rooms tick, write radio messages/decisions, and serve replay queries simultaneously.
- Verified in `phase12_scalability_ha.test.ts` Test 6: concurrent simulation ticks, message/decision writes, replay seek, and `POST /api/admin/backups` complete cleanly in parallel returning backup status `VERIFIED`.
- Interrupted `.tmp` / `.restoring` artifacts left by mid-operation crashes are removed at startup by `backupManager.cleanupInterruptedBackups()`.
