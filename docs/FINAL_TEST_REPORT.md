# PS 26248: Final Acceptance Test & Performance Benchmark Report (Phase 14)

**Project:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Institution:** Ministry of Defence / Defence Services Staff College (DSSC), Wellington  
**Date:** 2026-12-08  
**Verification Host:** `win32 10.0.26300 (x64)`, `13th Gen Intel(R) Core(TM) i7-13645HX` (`20` logical cores), `15.7 GB` RAM, Node `v26.14.0`, `pnpm 9.15.9`

---

## 1. Automated Build, Typecheck, Air-Gap & Test Commands

```powershell
pnpm -r typecheck
pnpm -r build
node scripts/build-airgap-package.mjs
pnpm -r test
pnpm run test:e2e
```

---

## 2. Complete Test Suite Results (**26 Files, 163 Tests Passing**)

### `@ps26248/engine` (**5 Files, 20 Tests**)
| File | Tests | Verified Scope | Result |
| :--- | :---: | :--- | :---: |
| `packages/engine/tests/rng.test.ts` | 9 | Deterministic seeded PRNG & distribution invariants | **PASS** |
| `packages/engine/tests/degradation.test.ts` | 2 | 6-stage comm degradation pipeline, burst loss & garbling | **PASS** |
| `packages/engine/tests/engine.test.ts` | 2 | Scenario cloning, detection, objective & belief-state loop | **PASS** |
| `packages/engine/tests/adaptive.test.ts` | 4 | Deterministic adaptive rules, cooldowns, freezes & snapshots | **PASS** |
| `packages/engine/tests/training_packs.test.ts` | 3 | Schema validation & 50-tick playability of built-in packs | **PASS** |

### `@ps26248/web` (**5 Files, 15 Tests**)
| File | Tests | Verified Scope | Result |
| :--- | :---: | :--- | :---: |
| `apps/web/tests/phase10_a11y_i18n.test.tsx` | 5 | EN/HI parity, contrast ratios, ARIA live, zero external CDNs | **PASS** |
| `apps/web/tests/phase11_adaptive_ui.test.tsx` | 3 | Adaptive Engine UI, Replay difficulty badge, AAR adaptive tab | **PASS** |
| `apps/web/tests/phase12_admin_ui.test.tsx` | 2 | Bilingual EN/HI parity & live capacity card SSR DOM | **PASS** |
| `apps/web/tests/phase13_governance_ui.test.tsx` | 3 | Governance panel (`CHAIN INTACT` / `TAMPER ALERT` / holds) SSR | **PASS** |
| `apps/web/tests/phase14_ui_acceptance.test.tsx` | 2 | `ReplayTimelineBar` perspective RBAC scoping (`P14-DEF-02`), `DecisionConsole` & `DiagnosisPanel` accessible labels & zero external URLs | **PASS** |

### `@ps26248/sim-server` (**16 Files, 128 Tests**)
| File | Tests | Verified Scope | Result |
| :--- | :---: | :--- | :---: |
| `tests/server.test.ts` | 5 | DB bootstrap, session creation/stepping, EW ticks & cleanup | **PASS** |
| `tests/replay.test.ts` | 9 | Event persistence, snapshots, deterministic seek & RBAC | **PASS** |
| `tests/scenarios.test.ts` | 14 | Scenario validation, playtest runner, CRUD, publish/archive/import | **PASS** |
| `tests/integration_e2e.test.ts` | 24 | Full 3-trainee + observer simulation, PACE comms, orders, AAR & restart | **PASS** |
| `tests/aar_analytics.test.ts` | 12 | 10 metrics, 4-quadrant classification, SAGAT, annotations & exports | **PASS** |
| `tests/rooms.test.ts` | 16 | Auth, scrypt hashing, token revocation, rate limits, rooms & RBAC | **PASS** |
| `tests/phase10_localization.test.ts` | 4 | Persisted `preferred_lang`, EN/HI training packs & historical versions | **PASS** |
| `tests/security_audit.test.ts` | 7 | Auth, redaction, RBAC, XSS/CSV safety & mid-session revocation | **PASS** |
| `tests/phase11_adaptive.test.ts` | 4 | Migration v6+, AI-off rule adaptation, overrides & AAR/replay history | **PASS** |
| `tests/phase9_training.test.ts` | 7 | Training scenario packs, Curriculum Builder versioning & persistence | **PASS** |
| `tests/phase13_governance.test.ts` | 8 | Migration v8, SHA-256 hash-chained `audit_logs`, holds, purges & provenance | **PASS** |
| `tests/backup_recovery.test.ts` | 5 | WAL online backups, SHA-256 verification, atomic restore & forward upgrade | **PASS** |
| `tests/phase14_acceptance_e2e.test.ts` | 2 | Complete 10-step Acceptance Exercise + isolated DB restore & Dedicated 15-Vector Security Regression Suite | **PASS** |
| `tests/phase12_scalability_ha.test.ts` | 7 | WAL tuning, `/readyz`, bounded `EventStore`, 20-client isolation, WS reconnect/idempotency, `429` limits, shutdown flush | **PASS** |
| `tests/performance.test.ts` | 3 | 100×100 / 50-unit 1000-tick benchmark, 500-tick persistence, 100 seeks & concurrent WS | **PASS** |
| `tests/deployment.test.ts` | 1 | Clean isolated temp deployment from `deploy/ps26248-airgap` (**Schema v8**), CLI scripts, offline static assets & 23-step E2E | **PASS** |

---

## 3. Phase 14 Performance & Stability Re-Benchmark vs Phase 12 Baseline

Executed via `node scripts/phase12-load-runner.mjs` cleanly against the Phase 14 compiled codebase:

| Workload Scenario | Phase 12 Baseline (Wall / p95 / errs) | Phase 14 Observed (Wall / p95 / RSS / Heap / errs) | Throughput (`events/s` \| `ws/s`) |
| :--- | :---: | :---: | :---: |
| **5 users / 1 room (15 ticks)** | `411 ms` / `57.86 ms` / `0` errs | `435 ms` / `80.09 ms` / `138 MB` RSS / `38 MB` Heap / **`0` errs** | `126.5` ev/s \| `241.6` WS/s |
| **10 users / 2 rooms (15 ticks)** | `471 ms` / `119.16 ms` / `0` errs | `514 ms` / `99.68 ms` / `171 MB` RSS / `48 MB` Heap / **`0` errs** | `208.3` ev/s \| `408.8` WS/s |
| **25 users / 5 rooms (15 ticks)** | `912 ms` / `199.51 ms` / `0` errs | `968 ms` / `201.55 ms` / `220 MB` RSS / `63 MB` Heap / **`0` errs** | `267.7` ev/s \| `542.6` WS/s |
| **50 users / 10 rooms (15 ticks)** | `1,571 ms` / `393.60 ms` / `0` errs | `1,658 ms` / `394.72 ms` / `232 MB` RSS / `88 MB` Heap / **`0` errs** | `299.7` ev/s \| `633.2` WS/s |
| **25 users / 5 rooms + Reconnect Storm (`12` forced drops, 20 ticks)** | `1,094 ms` / `208.50 ms` / `12/12` synced / `0` errs | `1,206 ms` / `209.33 ms` / `192 MB` RSS / `54 MB` Heap / **`12/12` synced** (`idempotencyDeduplicated: true`, `794` WS frames, **`0` errs**) | `228.0` ev/s \| `658.2` WS/s |

Engine unit benchmark (`performance.test.ts` on Phase 14 build):
- `LargeScenarioInit(100x100, 50units)` = `18.85 ms` | `1000TicksTotal` = `176.89 ms` (`0.177 ms/tick`) | `AvgSnapshotExport` = `0.11 ms`
- `500TicksPersisted` = `384.73 ms` (`187` events, `20` snapshots) | `100ReplaySeeks` = `1,880.64 ms` | `AvgAARGen` = `26.13 ms` | `10Exports(CSV+HTML)` = `227.75 ms` | `ServerRestartRehydrate` = `18.16 ms`

---

## 4. Offline Air-Gap & Live Browser Verification Status

- **Offline Air-Gap Static Bundle Scan (`deploy/ps26248-airgap/public/`):** Verified `0` external `http://` / `https://` network resource references (outside standard W3C SVG XML namespace & OSS library notices).
- **Live Browser Check (`http://127.0.0.1:3017`):** Attempted via `browser` subagent (`9c6f70da-d56d-4e23-94f5-6f7e5b4b26f1`). Reported `BLOCKED` (`ENOENT: no such file or directory, open 'C:\Users\kunal\AppData\Local\Google\Chrome\User Data\DevToolsActivePort'`). Live interactive Chrome UI rendering remains **`Not verified`**.
