# PS 26248 — Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments

**Organization:** Ministry of Defence (MoD) / Defence Services Staff College (DSSC)  
**Version:** `1.15.0` (`Build ID: ps26248-1.15.0-20261208`) · **Schema:** SQLite `v8` (`WAL`) · **Air-Gap Mode:** Built-in (`AI_ENABLED=false` default)

---

## Overview

PS 26248 is an offline-capable, multi-role command-and-control simulation and decision-making trainer designed for contested and degraded communication environments. It separates **in-exercise tactical communication degradation** (delay, Gilbert-Elliott burst drops, message expiry, garble, phantom spoofing, PACE failover, EMCON silence, total comms denial, EW/Cyber injects) from **real application network state** (WebSocket connectivity, exponential backoff reconnect, RTT PING/PONG latency, state sequence sync, local offline action queue with 10-minute expiration safety and server idempotency).

## Preserved Architecture

- **Monorepo:** `pnpm` workspaces (`packages/schema`, `packages/config`, `packages/engine`, `apps/sim-server`, `apps/web`).
- **Frontend (`@ps26248/web`):** Vite 5 + React 18 + local HTML5 Canvas tactical radar & accessible tabular unit view, bilingual **English (`en`) / Hindi (`hi`)**, zero external CDN/font/map-tile requests.
- **Simulation Server (`@ps26248/sim-server`):** Node.js `v22.5+` (verified `v26.14.0`) + Fastify v4 + `@fastify/websocket` (`ws` on `/ws/session`, JSON sync/heartbeat protocol) + `@fastify/static`.
- **Engine (`@ps26248/engine`):** Deterministic `Mulberry32` seeded simulation engine, belief-state separation, detection/degradation models, rule-based adaptive difficulty, and scenario packs.
- **Database:** Built-in `node:sqlite` (`DatabaseSync` WAL mode, forward migrations `v1–v8`). Single-node architecture.

---

## Quick Start (Local Development or Production Air-Gap Server)

### Prerequisites
- **Node.js `>= 22.5.0`** (includes built-in `node:sqlite`; verified on `v26.14.0`)
- **`pnpm >= 9.0.0`** (required only for building from monorepo source; pre-built air-gap bundles need only `node`)

### 1. Run Pre-Built Production / Air-Gap Bundle (`http://localhost:3001`)

From the repository root after `pnpm -r build` + `node scripts/build-airgap-package.mjs`:

```powershell
cd e:\ps26248-2026
node scripts/build-airgap-package.mjs
$env:DATABASE_PATH="E:\ps26248-2026\deploy\ps26248-airgap\data\sim_trainer.db"
node deploy/ps26248-airgap/scripts/db-init.mjs

$env:HOST="127.0.0.1"
$env:PORT="3001"
$env:AI_ENABLED="false"
$env:BACKUP_DIR="E:\ps26248-2026\deploy\ps26248-airgap\data\backups"
$env:STATIC_DIR="E:\ps26248-2026\deploy\ps26248-airgap\public"
node deploy\ps26248-airgap\dist\index.js
```

Open **`http://localhost:3001`** (or **`http://127.0.0.1:3001`**). Verify health cleanly with `node deploy/ps26248-airgap/scripts/health-check.mjs`.

### 2. Development Mode & Workspace Commands

```powershell
pnpm -r build          # Compile schema, config, engine, web, sim-server
pnpm -r typecheck      # Strict tsc --noEmit across all packages
pnpm -r test           # Run full Vitest unit & integration suites
pnpm run test:e2e      # Run web + sim-server acceptance, governance, & deployment E2E suites
pnpm run build:airgap  # Assemble self-contained deploy/ps26248-airgap/
pnpm run release:package # Stage release/ps26248-v1.15.0 + offline .zip + SHA256SUMS.txt
```

---

## Development / Training Accounts (Seeded Defaults)

> [!WARNING]
> Default classroom credentials use `DSSC_DEFAULT_USER_PASSWORD` (`dssc2026` in seeded development fixtures). **Always override `DSSC_DEFAULT_USER_PASSWORD` in `.env` before initializing a production database** and rotate seeded accounts immediately after deployment. Production Vite builds omit default password hints from the login screen.

| Username | Role / Access | Default Dev Password |
| :--- | :--- | :--- |
| `admin` | `Lt. Gen. H. S. Rawat (Commandant DSSC)` · `ADMIN` | `dssc2026` |
| `director` | `Col. V. Ramanathan (Chief Instructor)` · `WHITE_CELL_DIRECTOR` (`INSTRUCTOR`) | `dssc2026` |
| `hq_cmd` | `Brig. S. Sengupta (Joint Force Commander)` · `HQ_COMMANDER` | `dssc2026` |
| `land_cmd` | `Lt. Col. A. Rathore (1 Strike Corps)` · `LAND_COMMANDER` | `dssc2026` |
| `air_ctrl` | `Wg. Cdr. K. Nambiar (TACDE / Strike Wing)` · `AIR_CONTROLLER` | `dssc2026` |
| `maritime_cmd` | `Cdr. P. Bhardwaj (Western Fleet)` · `MARITIME_OFFICER` | `dssc2026` |
| `cyber_ew` | `Maj. D. Mukherjee (Electronic Warfare Regt)` · `CYBER_EW_SPECIALIST` | `dssc2026` |
| `observer` | `Col. R. Kaushik (Directing Staff Evaluator)` · `OBSERVER` | `dssc2026` |

*(Exact seeded users are defined in `apps/sim-server/src/db.ts` -> `seedDefaultUsers()`, initialized via `DSSC_DEFAULT_USER_PASSWORD || 'dssc2026'`.)*

---

## Verification & Key Documentation Index

- **Final System & Acceptance Documentation:**
  - [docs/FINAL_SYSTEM_AUDIT.md](./docs/FINAL_SYSTEM_AUDIT.md)
  - [docs/FINAL_DEFECT_REGISTER.md](./docs/FINAL_DEFECT_REGISTER.md)
  - [docs/CROSS_QUESTION_VERIFICATION_MATRIX.md](./docs/CROSS_QUESTION_VERIFICATION_MATRIX.md)
  - [docs/NETWORK_RESILIENCE_REPORT.md](./docs/NETWORK_RESILIENCE_REPORT.md)
  - [docs/SECURITY_VERIFICATION_REPORT.md](./docs/SECURITY_VERIFICATION_REPORT.md)
  - [docs/DATABASE_RECOVERY_REPORT.md](./docs/DATABASE_RECOVERY_REPORT.md)
  - [docs/PERFORMANCE_TEST_REPORT.md](./docs/PERFORMANCE_TEST_REPORT.md)
  - [docs/AIR_GAPPED_VERIFICATION_REPORT.md](./docs/AIR_GAPPED_VERIFICATION_REPORT.md)
  - [docs/FINAL_ACCEPTANCE_TEST_REPORT.md](./docs/FINAL_ACCEPTANCE_TEST_REPORT.md)
- **Operational Manuals & Design:** [USER_MANUAL.md](./docs/USER_MANUAL.md), [INSTRUCTOR_MANUAL.md](./docs/INSTRUCTOR_MANUAL.md), [ADMIN_MANUAL.md](./docs/ADMIN_MANUAL.md), [DEPLOYMENT_GUIDE.md](./docs/DEPLOYMENT_GUIDE.md), [OFFLINE_DEPLOYMENT_GUIDE.md](./docs/OFFLINE_DEPLOYMENT_GUIDE.md), [DESIGN.md](./docs/DESIGN.md), [KNOWN_LIMITATIONS.md](./docs/KNOWN_LIMITATIONS.md).

## Documented Architectural & Operational Boundaries

1. Single-node Node.js + `node:sqlite` WAL (`<= 50` simultaneous users / `10` rooms tested cleanly; no active-active multi-node clustering).
2. Uses `@fastify/websocket` (`ws`) rather than `Socket.IO`.
3. Printable AAR reports render self-contained `@media print` HTML (`/api/aar/:sessionId/print`) for offline browser `Print to PDF` rather than bundling a server PDF renderer binary.
4. Security checks reflect internal automated regression & code review (no third-party penetration test or statutory certification); physical screen-reader audio output (NVDA/JAWS) remains for staging verification.
