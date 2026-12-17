# PS 26248: Load Testing Methodology & Measured Scalability Results

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Phase:** 12 — Multiplayer Stress Testing, Scalability & High Availability  
**Harness:** `scripts/phase12-load-runner.mjs` + `apps/sim-server/tests/phase12_scalability_ha.test.ts` + `apps/sim-server/tests/performance.test.ts`

---

## 1. Reproducible Test Harness

All concurrency and fault-injection measurements run locally against isolated temporary SQLite WAL databases and compiled `@ps26248/engine` + `@ps26248/sim-server` ESM builds without external cloud load generators:

```powershell
# Ensure workspace is compiled first
pnpm -r build

# 1. Baseline & Multi-User Scaling Profiles (5, 10, 25, 50 concurrent users across 1-10 rooms)
node scripts/phase12-load-runner.mjs --users=5,10,25,50 --ticks=15

# 2. Active Reconnect Storm & Duplicate Idempotency Fault Injection (25 users, 5 rooms, 20 ticks)
node scripts/phase12-load-runner.mjs --users=25 --ticks=20 --reconnect-storm
```

### Workload Steps Executed Per User Profile (`5 / 10 / 25 / 50`)
1. Seed one director + `N` independent disposable user accounts (`load_user_0..N-1`) with unique scrypt hashes into isolated WAL SQLite.
2. Execute `N + 1` concurrent `POST /api/auth/login` calls using non-blocking worker-thread `scrypt` (`verifyPasswordAsync`).
3. Create `R = clamp(ceil(N / 5), 1, 10)` rooms, concurrently join all `N` users, mark all ready, and start all `R` sessions simultaneously.
4. Establish `N` independent `ws` WebSocket sessions with `AUTH` handshake frames (verified token, room membership, and role mapping).
5. Execute `ticksPerSession` simulation steps interleaved with two concurrent waves (`2 * N` HTTP transmissions + `2 * N` tactical decisions) across all active rooms.
6. Run concurrent replay seeks (`GET /api/replay/:id/state?tick=5`), session completions (`POST /api/sessions/:id/complete`), and AAR compilations (`GET /api/aar/:id`).
7. When `--reconnect-storm` is active, forcibly close 50% of active WebSockets mid-run (`1006`), reconnect with `{ reconnect: true }` + `REQUEST_SYNC`, confirm live `BELIEF_TICK` rehydration, and submit duplicate `clientEventId` mutations verifying `deduplicated: true`.

---

## 2. Measured Reference Hardware & Results (`2026-12-08`)

- **Host Specs:** `13th Gen Intel(R) Core(TM) i7-13645HX` (`20` logical cores), `15.7 GB` RAM, Windows `10.0.26300` (`x64`), Node `v26.14.0`, `pnpm 9.15.9`, SQLite WAL `Schema v7`.
- **Single-Scenario Large Engine Microbenchmark (`performance.test.ts`):** `100x100` grid, `50` tactical entities, `1,000` ticks completed in `133.60 ms` (`0.134 ms/tick`, `0.13 ms/snapshot`).
- **Pre-Opt vs Post-Opt Concurrent Multi-Room Scaling:**
  - `5` users / `1` room: `411 ms` total, `133.8 events/s`, `255.5 WS frames/s`, HTTP `p50 = 11.15 ms`, `p95 = 57.86 ms` (down from `252.11 ms`), `0` errors.
  - `10` users / `2` rooms: `471 ms` total, `218.8 events/s`, `446.1 WS frames/s`, HTTP `p50 = 16.18 ms`, `p95 = 119.16 ms` (down from `502.90 ms`), `0` errors.
  - `25` users / `5` rooms: `912 ms` total, `281.7 events/s`, `575.4 WS frames/s`, HTTP `p50 = 32.38 ms`, `p95 = 199.51 ms` (down from `1,206.42 ms`), `0` errors.
  - `50` users / `10` rooms: `1,571 ms` total, `330.5 events/s`, `668.6 WS frames/s`, HTTP `p50 = 67.82 ms`, `p95 = 393.60 ms` (down from `2,382.13 ms`), `sqlCount = 0.05 ms`, `RSS = 241 MB`, `heapUsed = 99 MB`, `0` errors.
  - `25` users + `--reconnect-storm` (`20` ticks): `1,094 ms` total, `12 / 12` dropped sockets cleanly reconnected & synced, duplicate suppression passed, `p95 = 208.50 ms`, `0` errors.
