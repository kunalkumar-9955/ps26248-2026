# PS 26248: Phase 8 Performance & Stability Benchmark Report

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Test Suite:** `apps/sim-server/tests/performance.test.ts`  
**Date:** 2026-12-07

---

## 1. Hardware & Test Environment

All measurements below were recorded directly by executing `vitest run` (`apps/sim-server/tests/performance.test.ts`) on the target workstation—no simulated or extrapolated figures.

| Component | Observed Configuration |
| :--- | :--- |
| **CPU** | 13th Gen Intel(R) Core(TM) i7-13645HX (20 logical cores) |
| **System Memory** | 16 GB RAM |
| **Operating System** | Windows (PowerShell 5.1 host) |
| **Runtime** | Node.js `v26.14.0` + built-in `node:sqlite` (`DatabaseSync` WAL mode) |
| **Database Mode** | `:memory:` SQLite with WAL pragmas in `vitest.config.ts` (disk WAL verified separately in `backup_recovery.test.ts` & `deployment.test.ts`) |
| **Large Stress Scenario** | 100×100 terrain grid (10,000 cells), 50 combat entities (Blue/Red), 1,200 max ticks |

---

## 2. Performance Audit & Implemented Optimizations

### Bottlenecks Identified Prior to Optimization
1. **Replay Seeking Overhead (`apps/sim-server/src/replay_manager.ts`):**
   - `getScenarioForSession()` called `JSON.parse()` on the full `scenario_snapshot_json` (~10,000 terrain cells) on every seek.
   - `seekToTick()` constructed a **second** `new SimulationEngine(scenario, ...)` (deep-cloning all 10,000 terrain cells via `structuredClone`) even on cached snapshots, solely to read belief tracks, comm links, and accuracy.
2. **Sequential SQLite Event Persistence (`apps/sim-server/src/session_manager.ts`):**
   - Replaced per-event individual `INSERT` calls with `persistEventsBatch()` wrapped in a single SQLite `BEGIN IMMEDIATE ... COMMIT` transaction.
3. **Database Query Scans & Memory Growth (`apps/sim-server/src/db.ts`, `auth/crypto.ts`, `session_manager.ts`):**
   - Added Schema Migration **v3** adding compound indices across hot replay and AAR queries (`idx_messages_session_tick`, `idx_messages_session_status_deliv`, `idx_decisions_session_tick`, `idx_decisions_session_role`, `idx_diagnoses_session_tick`, `idx_probes_session_user`, `idx_auth_tokens_expires`).
   - Bounded `session.divergenceHistory` (`MAX_DIVERGENCE_HISTORY = 3600`), `logger` ring buffers (250 logs / 100 errors), `ReplayManager.snapshotCache` (LRU 200), `ReplayManager.scenarioCache` (LRU 24), and `RateLimiter` key maps (`maxKeys = 5000` with TTL pruning).

### Replay Optimization Applied (`apps/sim-server/src/replay_manager.ts`)
- Added bounded `scenarioCache` (24 entries) in `getScenarioForSession()` to eliminate repeated megabyte-scale JSON parses.
- Modified `seekToTick()` to extract `commLinks`, `commNodes`, `beliefTracks`, and belief accuracy directly from the returned `SerializedWorldSnapshot`, removing redundant `SimulationEngine` instantiation and `structuredClone` of terrain cells on every seek.

---

## 3. Actual Measured Benchmark Results (Before vs. After Optimization)

| Benchmark Metric (`performance.test.ts`) | Before Replay Opt (`task-474`) | After Replay Opt (`task-494`) | Observed Change / Notes |
| :--- | :---: | :---: | :--- |
| **Large Scenario Init (100×100, 50 units)** | `25.75 ms` | `28.49 ms` | Sub-30 ms deterministic terrain + entity hydration |
| **1,000 Engine Ticks (100×100, 50 units)** | `184.87 ms` (`0.185 ms/tick`) | `182.95 ms` (`0.183 ms/tick`) | >5,400 ticks/sec headroom (target rate 1,000 ms/tick) |
| **Average Snapshot Export** | `0.15 ms` | `0.15 ms` | Negligible overhead every 25 ticks |
| **500 Ticks Persisted (187 events, 20 snapshots)** | `320.99 ms` | `307.66 ms` | Single-transaction batch persistence (<0.62 ms/tick) |
| **100 Replay Seeks (across 500 ticks, 100×100 grid)** | **`5,100.36 ms`** (`51.0 ms/seek`) | **`2,410.46 ms`** (`24.1 ms/seek`) | **52.7% latency reduction (2.12× faster)** |
| **Average Full AAR Generation** | `40.52 ms` | `36.73 ms` | Computed dynamically across all 10 indicators & timeline |
| **10 Exports (5× CSV + 5× Print HTML)** | `313.79 ms` | `271.30 ms` | ~27.1 ms average per export |
| **Server Restart Rehydration (500-tick session)** | `27.13 ms` | `27.10 ms` | Near-instant snapshot-based recovery |
| **6 Concurrent Authenticated WS Clients (15 ticks)** | `219.33 ms` | `254.58 ms` | 100% delivery (`>= 15` ticks/client), zero drops |
| **Node.js Process Heap Used at Benchmark End** | `159 MB` | **`133 MB`** | `-26 MB` memory footprint reduction |

---

## 4. Long-Run Stability Guarantees

- Active tick timers are tracked per session and halted cleanly on `pauseSession()`, `SIGINT`/`SIGTERM` shutdown, and `backupManager.restoreBackup()` (`sessionManager.stopAllTimers()`).
- Sliding-window rate limiters, log ring buffers, snapshot caches, and divergence histories all enforce strict upper bounds, preventing unbounded heap growth over multi-hour exercises.
- Frontend WebSocket hook (`SimulationContext.tsx`) cleans up socket instances on unmount/logout and applies bounded exponential backoff (`1s` -> `2s` -> `4s` -> `10s` cap) only for transient disconnects (stopping immediately on `4001` expired auth or `4003` room rejection).
