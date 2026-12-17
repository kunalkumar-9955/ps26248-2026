# PS 26248: Crash Recovery, Shutdown & High-Availability Architecture

**Modules:** `apps/sim-server/src/index.ts`, `apps/sim-server/src/session_manager.ts`, `apps/sim-server/src/app.ts`, `apps/sim-server/src/routes/admin.ts`, `packages/engine/src/eventstore.ts`, `apps/web/src/components/AdminOpsModal.tsx`

---

## 1. Graceful Shutdown Checkpointing (`SIGINT` / `SIGTERM`)

When `SIGINT` or `SIGTERM` arrives (`apps/sim-server/src/index.ts`), `gracefulShutdown()` invokes `sessionManager.gracefulShutdownFlush()` BEFORE closing HTTP/WS listeners and SQLite:
1. Stops all active simulation interval timers to prevent partial mid-tick state mutation.
2. Flushes pending in-memory events to SQLite `sim_events`.
3. Captures fresh state snapshots via `saveSnapshot(...)` for active `RUNNING` sessions and updates their DB rows cleanly to `PAUSED` (`current_tick` synchronized) inside a retried SQLite update.
4. Broadcasts clean `SESSION_META` / WebSocket `1001 Server shutting down` closure via Fastify `onClose`, closes SQLite cleanly, and logs `PAUSED` + `snapshotsSaved` telemetry.

---

## 2. Crash Recovery on Restart (`sessionManager.init()`)

If the host reboots or the Node process dies uncleanly (`SIGKILL` / power loss), sessions that were `RUNNING` stay marked `'RUNNING'` inside SQLite `sessions`. Upon startup:
1. `backupManager.cleanupInterruptedBackups()` removes incomplete temp files.
2. `pruneOldIdempotencyRecords(48)` removes stale idempotency keys (`> 48h`).
3. `sessionManager.init()` rehydrates active `CREATED`, `RUNNING`, `PAUSED`, and `COMPLETED` sessions from latest `snapshots` + `sim_events` tail deltas:
   - Any session whose persisted DB status was still `'RUNNING'` is flagged as an interrupted crash recovery (`interruptedSessionIds`), safely transitioned to `'PAUSED'` in SQLite (preventing blind runaway ticks on reboot before participants reconnect), and recorded in `RecoverySummary` (`recoveredAt`, `restoredSessionsCount`, `interruptedSessionIds`, `prunedIdempotencyRecords`).
4. Adaptive hooks (`adaptiveManager.registerSessionHooks()`) re-attach deterministically after rehydration.

---

## 3. Bounded In-Memory State (`EventStore` + LRU Session Eviction)

- **`EventStore` Rolling Ring (`packages/engine/src/eventstore.ts`):** Caps live RAM events per active engine at `maxInMemoryEvents = 2000` while maintaining exact `O(1)` `latestTick`, cumulative `totalAppendedCount()`, and chained SHA-256 `evictedChainHash` prefixes whenever older events roll out of memory. Complete event history remains queryable from SQLite for Replay & AAR.
- **Completed-Session Eviction (`session_manager.ts`):** Caps completed in-memory engine instances (`MAX_COMPLETED_IN_MEMORY_SESSIONS = 40`), evicting oldest inactive completed engines cleanly from RAM while preserving full SQLite replay & AAR access on demand (`evictedCompletedSessions`).

---

## 4. Health Probes & Live Admin Capacity Console

- **`GET /health`:** Fast unauthenticated liveness check (`status: 'OPERATIONAL'`, active WS count, `airGapMode: true`, `aiEnabled`).
- **`GET /readyz`:** Readiness probe verifying DB health, applied schema version (`>= 7`), current runtime `capacity` metrics, and startup `recovery` summary (`503` if degraded).
- **Administrator Console (`GET /api/admin/overview` & `AdminCapacityTelemetryCard`):** Live observability rendered in `AdminOpsModal.tsx` (`OVERVIEW` tab, EN & HI) displaying active WS connections, reconnect count, heartbeat drops, duplicate events prevented, recent connection failures, running/paused/completed counts, tick avg/max duration ms, CPU `user`/`system` ms, memory RSS/Heap, evicted LRU count, and crash recovery summary.
