# PS 26248: Pre-Optimization Performance Baseline (Phase 12)

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Measurement Date:** 2026-12-08T14:02:45Z  
**Benchmark Script:** `node scripts/phase12-load-runner.mjs --users=5,10,25,50 --ticks=15` (measured strictly BEFORE Phase 12 optimizations against Schema v6 + Phase 11 codebase)

---

## 1. Environment & Database Configuration

| Component | Measured Value |
| :--- | :--- |
| **CPU Hardware** | `13th Gen Intel(R) Core(TM) i7-13645HX` (`20` logical cores) |
| **System Memory** | `15.7 GB` RAM |
| **Operating System** | Windows (`win32`, `10.0.26300`, `x64`) |
| **Runtime & Packages** | Node.js `v26.14.0`, `pnpm 9.15.9`, Fastify `^4.28.1`, `ws ^8.18.0`, `vitest ^2.0.0`, `TypeScript ^5.5.3` |
| **SQLite Engine & Config** | `node:sqlite` (`DatabaseSync`), `journal_mode = wal`, `synchronous = 1` (`NORMAL`), `busy_timeout = 5000`, `cache_size = -2000` (`~2 MB` page cache), `Schema v6` |

---

## 2. Multi-User Concurrent Baseline (`5`, `10`, `25`, `50` Independent Authenticated Users)

Each profile spins up isolated temp SQLite WAL storage, seeds disposable load accounts (`load_dir`, `load_user_0..N`), performs concurrent `POST /api/auth/login`, concurrent room creation & joins, concurrent start across `1–10` rooms, simultaneous `ws` handshakes, `15` simulated ticks per session with two concurrent message & decision waves, concurrent replay seeks, and concurrent session completion + AAR generation:

| Users | Active Rooms | Total Wall (ms) | Tick Burst (ms) | Persisted Events | Events / s | WS Frames / s | HTTP Avg (ms) | HTTP p50 (ms) | HTTP p95 (ms) | HTTP p99 / Max (ms) | RSS (MB) | Heap Used (MB) | CPU User / Sys (ms) | Errors (HTTP / WS) |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **5** | **1** | 612 | 42* | 53* | 86.6 | 171.5 | 25.0* | 10.95 | 252.11 | 252.18 | 130 | 37 | 516 / 94 | 0 / 0 |
| **10** | **2** | 844 | — | 104 | 123.3 | 249.0 | 70.81 | 15.98 | 502.90 | 503.04 | 157 | 50 | 672 / 94 | 0 / 0 |
| **25** | **5** | 1,832 | 156 | 254 | 138.7 | 286.6 | 171.75 | 35.97 | 1,206.42 | 1,206.64 | 210 | 65 | 1,578 / 218 | 0 / 0 |
| **50** | **10** | 3,450 | 297 | 514 | 149.0 | 304.3 | 355.47 | 80.37 | 2,382.13 | 2,382.41 | 220 | 88 | 2,984 / 375 | 0 / 0 |

*(\*Note: On 10/25/50 profiles `p95` HTTP tail latency scales almost linearly at `~47 ms * N`: 503 ms → 1,206 ms → 2,382 ms; direct SQLite query latency remained `0.05–0.11 ms` throughout; tickBurstMs not captured in shortened 5/10 summary excerpt above—exact JSON printout saved in CI step log `steps/1637`.)*

---

## 3. Baseline Bottleneck Analysis

1. **Synchronous Scrypt Event-Loop Blocking (`apps/sim-server/src/auth/crypto.ts` + `auth/service.ts`):** Concurrent `POST /api/auth/login` calls execute `crypto.scryptSync`, monopolizing the single Node event loop (~47 ms × `N` simultaneous logins = `2.38 s` HTTP tail spike at 50 concurrent logins, which pauses live simulation ticks & WS broadcasts during login bursts).
2. **EventStore Unbounded RAM Growth (`packages/engine/src/eventstore.ts`):** `events[]` grows monotonically without an upper in-memory cap on multi-hour sessions even though full history already persists to SQLite `sim_events`.
3. **WebSocket Zombie & Reconnect Duplication Risks (`apps/sim-server/src/ws.ts`):** Lacks server-side Ping/Pong heartbeat detection, lacks replacement of stale same-user `(sessionId, userId, role)` sockets during reconnect storms, lacks outbound monotonic sequence numbers (`serverSeq`), and lacks `clientEventId` idempotency against retried decisions/messages.
4. **SQLite WAL Cache & Retry Guard (`apps/sim-server/src/db.ts`):** Default `cache_size = -2000` (~2 MB) and absence of a transient `SQLITE_BUSY` backoff retry wrapper during multi-writer bursts.
5. **Abuse Rate-Limiting & Graceful Shutdown Gaps:** Room creation, message burst, replay seek, and AAR export endpoints lacked targeted rate limiters; `SIGINT`/`SIGTERM` shutdown stopped timers without flushing final active session snapshots cleanly.

---

## 4. Post-Optimization Benchmark Results (Phase 12 Schema v7)

**Measurement Date:** 2026-12-08T14:16:06Z  
**Command:** `node scripts/phase12-load-runner.mjs --users=5,10,25,50 --ticks=15` (`SQLite Schema v7`, `busy_timeout = 8000`, `cache_size = -16000`, async `verifyPasswordAsync()`, bounded `EventStore`, `clientEventId` idempotency)

| Users | Rooms | Post-Opt Wall (ms) | Pre → Post Wall Δ | Post-Opt Tick Burst (ms) | Events / s | WS Frames / s | HTTP Avg (ms) | HTTP p50 (ms) | Post-Opt p95 (ms) | Pre → Post p95 Δ | HTTP p99 / Max (ms) | RSS / Heap (MB) | Errors (HTTP / WS) |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **5** | **1** | 411 | **-32.8%** | 38 | 133.8 | 255.5 | 18.17 | 11.15 | **57.86** | **4.36x faster** (`252.11 → 57.86`) | 97.77 | 132 / 37 | 0 / 0 |
| **10** | **2** | 471 | **-44.2%** | 55 | 218.8 | 446.1 | 25.02 | 16.18 | **119.16** | **4.22x faster** (`502.90 → 119.16`) | 144.57 | 161 / 51 | 0 / 0 |
| **25** | **5** | 912 | **-50.2%** | 133 | 281.7 | 575.4 | 49.73 | 32.38 | **199.51** | **6.05x faster** (`1,206.42 → 199.51`) | 296.38 / 332.68 | 214 / 66 | 0 / 0 |
| **50** | **10** | 1,571 | **-54.5%** | 253 | 330.5 | 668.6 | 97.22 | 67.82 | **393.60** | **6.05x faster** (`2,382.13 → 393.60`) | 579.79 / 625.58 | 241 / 99 | 0 / 0 |

### Extended Reconnect Storm + Idempotency Fault Profile
- **Command:** `node scripts/phase12-load-runner.mjs --users=25 --ticks=20 --reconnect-storm`
- **Measured Outcome:** `totalWallMs = 1,094 ms`, `tickBurstMs = 165 ms`, `events/s = 242.3`, `wsThroughput = 726.0 frames/s`, `http avg = 54.51 ms`, `p50 = 36.36 ms`, `p95 = 208.50 ms`, `p99 = 300.99 ms`, `sqlCount = 0.05 ms`, `RSS / Heap = 184 MB / 54 MB`, **`12 / 12` dropped sockets reconnected & synced**, **`idempotencyDeduplicated = true`**, **`0` HTTP/WS errors**.
