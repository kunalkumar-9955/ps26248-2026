# PS 26248: Performance, Load & Scalability Test Report

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Benchmark Script:** `node scripts/phase12-load-runner.mjs --users=5,10,25,50 --ticks=15 --reconnect-storm`  
**Unit Benchmark Suite:** `apps/sim-server/tests/performance.test.ts` (`3/3` PASS)

---

## 1. Recorded Test Environment

| Component | Measured Value |
| :--- | :--- |
| **CPU** | `13th Gen Intel(R) Core(TM) i7-13645HX` (`20` logical cores) |
| **Memory** | `15.7 GB` RAM |
| **Operating System** | Windows (`win32`, `10.0.26300`, `x64`) |
| **Runtime** | Node.js `v26.14.0`, `pnpm 9.15.9`, Fastify `^4.28.1`, `ws ^8.18.0` |
| **Database** | `node:sqlite` (`DatabaseSync`, `WAL`, `synchronous = 1`, `busy_timeout = 8000`, `cache_size = -16000`, `Schema v8`) |

---

## 2. Multi-User Load & Reconnect-Storm Measurements (Post-Final-Edit Run)

Each test profile runs against isolated disposable SQLite WAL storage and temporary test accounts covering concurrent logins, room creation/joins, simultaneous WebSocket handshakes (`Sec-WebSocket-Protocol`), `15` simulated ticks per room, concurrent message/decision waves, a forced WebSocket disconnect storm with idempotent reconnect sync (`REQUEST_SYNC` + duplicate `clientEventId` replay check), replay seeks, and AAR compilation:

| Concurrent Users | Active Rooms | Total Wall (ms) | Tick Burst (ms) | SQLite Query Latency (ms) | Persisted Events (Events/s) | WS Frames (Throughput/s) | HTTP Latency Avg / p50 / p95 / p99 (ms) | Reconnect Storm Recovery | RSS / Heap (MB) | CPU User / Sys (ms) | Errors (HTTP / WS) |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **5** | **1** | 512 | 49 | 0.16 | 51 (`99.7/s`) | 129 (`252.1/s`) | `21.17` / `12.25` / `83.09` / `108.68` | `2 / 2` (`idemp: true`) | `144` / `38` | `484` / `141` | `0` / `0` |
| **10** | **2** | 634 | 82 | 0.06 | 106 (`167.3/s`) | 270 (`426.2/s`) | `27.59` / `17.23` / `108.44` / `156.20` | `5 / 5` (`idemp: true`) | `178` / `49` | `766` / `219` | `0` / `0` |
| **25** | **5** | 1,111 | 188 | 0.06 | 248 (`223.2/s`) | 669 (`602.2/s`) | `62.57` / `47.98` / `220.46` / `318.45` | `12 / 12` (`idemp: true`) | `223` / `76` | `1,859` / `250` | `0` / `0` |
| **50** | **10** | 2,008 | 355 | 0.08 | 522 (`259.9/s`) | 1,350 (`672.2/s`) | `112.85` / `80.49` / `426.65` / `633.13` | `25 / 25` (`idemp: true`) | `262` / `112` | `3,531` / `515` | `0` / `0` |

---

## 3. Additional Automated Benchmark Evidence (`performance.test.ts`)

- Verified bounded `EventStore` memory retention in `packages/engine/src/eventstore.ts`, asynchronous password verification in `auth/crypto.ts` preventing simultaneous login event-loop starvation, `500`-tick SQLite event batch persistence, `100x` replay seeks, and repeated AAR compilation/export benchmarks (`3/3` tests passed).

---

## 4. Documented Concurrency & Scalability Boundaries

1. **Tested Ceiling:** Verified cleanly up to **50 concurrent authenticated participants across 10 simultaneous rooms** on a single host (`262 MB` RSS, `426.65 ms` p95 HTTP latency, `0` errors).
2. **Single-Node Architecture:** PS 26248 stores active room state, timers, rate limiters, and WebSocket maps inside one Node.js process paired with local `node:sqlite` WAL storage. Multi-host horizontal load balancing is **not implemented**; larger brigade/college cohorts above `50–75` simultaneous users should run partitioned single-node classroom instances.
