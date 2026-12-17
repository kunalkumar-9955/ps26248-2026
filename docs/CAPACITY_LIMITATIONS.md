# PS 26248: Verified Capacity Envelope & Architectural Limitations

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Architecture:** Single-Node Node.js + Fastify + `ws` + Built-in `node:sqlite` (WAL) + Air-Gapped Vite Static Bundle  
**Benchmark Reference Hardware:** `13th Gen Intel(R) Core(TM) i7-13645HX` (`20` logical cores), `15.7 GB` RAM, Windows `10.0.26300` (`x64`), Node `v26.14.0`

---

## 1. Verified Supported Capacity (Single Air-Gapped Node)

- **Tested Concurrent Multiplayer Workload:** Up to **50 concurrent authenticated users across 10 active simulation rooms** verified with `0` HTTP errors and `0` WebSocket drops (`1,571 ms` full burst completion, `330.5 persisted events/s`, `668.6 WS frames/s`, HTTP `p50 = 67.82 ms`, `p95 = 393.60 ms`, `RSS = 241 MB`, `heapUsed = 99 MB`).
- **Simulation Engine Overhead:** On a `100x100` scenario with `50` tactical entities (`performance.test.ts`), `1,000` deterministic ticks executed in `133.60 ms` (`0.134 ms/tick`), leaving ample single-process headroom at default `1000 ms` (`1 Hz`) tactical tick intervals across `10+` simultaneous rooms.
- **Fault Recovery Under Load:** At `25` simultaneous clients across `5` rooms, dropping `12` live sockets simultaneously cleanly recovered `12 / 12` sockets via `reconnect: true` + `REQUEST_SYNC` with `idempotencyDeduplicated = true` and `0` persistent duplicates.

---

## 2. Explicit Technical & Architectural Limits (Unvarnished)

1. **Single-Process Deployment Only (No Multi-Node Horizontal Active-Active Clustering):**
   - Built-in `node:sqlite` WAL (`DatabaseSync`) supports high-speed single-writer local disk concurrency on one OS process (`busy_timeout = 8000`). Multiple load-balanced Fastify instances sharing the same file or local VM memory (`SessionManager.sessions`, `roomSockets`, in-memory `RateLimiter`) will diverge and hit `SQLITE_BUSY` write contention.
   - Multi-node horizontal clustering, shared-nothing failover across physical servers, or active-active replication is **not supported** by this architecture and would require externalizing session state, WebSocket pub/sub, and relational storage to a distributed stack (e.g., PostgreSQL + Redis).
2. **CPU-Bound Concurrent Password Login Storms:**
   - Moving scrypt verification to Node worker threads (`verifyPasswordAsync()`) prevented event-loop freezing for active rooms (`50` concurrent login bursts `p95` dropped from `2,382 ms` to `393.6 ms`). Beyond ~100 simultaneous login requests within 1 second on a 16-core LAN host, `scrypt` worker-pool saturation will naturally queue logins inside `libuv` (default `UV_THREADPOOL_SIZE=4` unless tuned). Staggered classroom sign-in or pre-issued session tokens remain recommended for large battalion cohorts (`> 50` trainees clicking Login in the exact same millisecond).
3. **In-Process Rate Limiter Memory & Reset Scope:**
   - All 9 rate limiters in `apps/sim-server/src/auth/crypto.ts` are in-process fixed/sliding windows keyed by user/IP/session and reset cleanly on server restart. Behind a NAT/proxy, IP-keyed fallback assumes accurate `request.ip` headers.
4. **Long-Duration Session Replay vs In-Memory Cache Bounds:**
   - `EventStore` keeps `<= 2,000` recent `SimEvent` objects per live engine in RAM and up to `40` completed sessions cached (`MAX_COMPLETED_IN_MEMORY_SESSIONS = 40`). Historical seeks older than the in-memory ring automatically query SQLite `snapshots` + `sim_events`. Multi-hour runs with very rapid ticks (`100 ms` tick rate) still grow WAL disk storage proportionally (~few MB per thousand events) and depend on periodic online backups (`adminActionRateLimiter`) and `idempotency_records` TTL pruning (`48h`).
5. **Graceful Restart vs Mid-Crash Packet In-Flight:**
   - `gracefulShutdownFlush()` checkpoints active sessions cleanly to `PAUSED` with `0` tick loss on `SIGINT`/`SIGTERM`. An abrupt hard kill (`SIGKILL`/power loss) rolls back active memory state to the latest committed SQLite WAL tick/snapshot and marks affected sessions `PAUSED` on restart (`interruptedSessionIds`), requiring participants' clients to sync cleanly upon reconnect.
