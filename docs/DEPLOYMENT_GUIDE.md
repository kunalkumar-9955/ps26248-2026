# PS 26248: Standard Production Deployment Guide

**Application:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer  
**Release Version:** `1.15.0` (`Schema v8`)  
**Supported OS Platforms:** Windows 10/11 / Server 2022 (`x64`) & Debian/Ubuntu/RHEL Linux (`x64` / `arm64`)

> [!NOTE]
> For systems with **zero network/internet access during installation**, follow [OFFLINE_DEPLOYMENT_GUIDE.md](file:///e:/ps26248-2026/docs/OFFLINE_DEPLOYMENT_GUIDE.md) using the prebuilt `deploy/ps26248-airgap/` package instead.

---

## 1. Runtime & Build Prerequisites

- **Node.js:** `v22.5.0+` (**verified on `v26.14.0`**) providing built-in `node:sqlite` (`DatabaseSync` without native C++ node-gyp compilation requirements).
- **pnpm:** `v9.15+` (for source builds).
- **Hardware Baseline:** Verified on 20 logical cores / 16 GB RAM handling 50 concurrent WebSocket users cleanly (`232 MB` RSS peak); minimum `4` CPU cores and `4 GB` RAM recommended for single-classroom deployment (`<= 25` cadets).
- **Browser Clients:** Modern Chromium/Edge or Firefox over LAN supporting HTML5 Canvas and WebSockets.

---

## 2. Standard Source Installation & Production Build

1. Obtain release source archive or clone repository onto target build/host machine:
   ```bash
   pnpm install --frozen-lockfile
   ```
2. Compile all monorepo packages (`schema`, `config`, `engine`, `web` Vite bundle, and `sim-server` TypeScript):
   ```bash
   pnpm -r build
   pnpm -r typecheck
   ```
3. *(Recommended)* Package consolidated self-contained runtime artifacts:
   ```bash
   node scripts/build-airgap-package.mjs
   ```

---

## 3. Environment Configuration (`.env`)

Copy root [.env.example](file:///e:/ps26248-2026/.env.example) to `.env` inside your deployment root (or `deploy/ps26248-airgap/.env`):

```env
NODE_ENV=production
PS26248_VERSION=1.15.0
HOST=0.0.0.0
PORT=3001
DATABASE_PATH=./data/sim_trainer.db
BACKUP_DIR=./data/backups
BACKUP_RETENTION_COUNT=10
AUTH_TOKEN_TTL_MS=86400000
DSSC_DEFAULT_USER_PASSWORD=<SET_STRONG_FACILITY_PASSCODE>
AI_ENABLED=false
ALLOW_ALL_ORIGINS=false
ALLOWED_ORIGINS=https://trainer.lan.local
STATIC_DIR=./public
```

- **Important:** Do **not** leave `DSSC_DEFAULT_USER_PASSWORD` blank or default in production. Set a strong institutional password prior to first DB initialization.
- Do **not** hardcode `localhost` URLs in frontend config — Vite builds use relative `/api/**` HTTP calls and derive `ws://` or `wss://` automatically from `window.location.host`.

---

## 4. Database Initialization & Schema Migrations

Initialize SQLite WAL storage (`Schema v8`) and seed required reference training packs cleanly before starting the server:
```bash
node deploy/ps26248-airgap/scripts/db-init.mjs
```
Or from development server directory:
```bash
pnpm --filter @ps26248/sim-server db:push
```
Forward migrations (`v1` -> `v8`) execute idempotently on existing older `.db` files on startup without destroying historical records.

---

## 5. Production Startup, Verification & Shutdown

- **Start (Built Bundle):**
  - Windows: `deploy\ps26248-airgap\start-server.bat`
  - Linux: `./deploy/ps26248-airgap/start-server.sh`
  - Foreground / Systemd / PM2: `node deploy/ps26248-airgap/dist/index.js` (ensure working directory contains `.env` & `public/`).
- **Verify Health & Readiness:**
  ```bash
  node deploy/ps26248-airgap/scripts/health-check.mjs
  ```
  Confirm HTTP `200` on `/health` (`"version": "1.15.0"`, `"status": "OPERATIONAL"`, `"schemaVersion": 8`) and `/readyz` (`"ready": true`).
- **Graceful Shutdown:**
  - Send `SIGTERM` or `SIGINT` (or run `stop-server.sh` / `stop-server.bat`) cleanly. `gracefulShutdownFlush()` checkpoints active simulation sessions safely to `PAUSED` and closes SQLite WAL cleanly (`0` committed tick loss).

---

## 6. LAN Reverse Proxy (TLS Recommendation)

For multi-station classroom LANs, bind PS 26248 to `HOST=127.0.0.1` (`PORT=3001`) behind Nginx or Caddy terminating TLS (`https://` & `wss://`), forwarding `Upgrade` / `Connection` WebSocket headers to `/ws/session` and setting `ALLOWED_ORIGINS=https://<your-lan-hostname>`.
