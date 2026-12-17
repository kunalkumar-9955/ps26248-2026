# PS 26248: Offline & Air-Gapped Deployment Guide

**Application:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer  
**Release Version:** `1.15.0` (`Schema v8`)  
**Air-Gap Package Path:** `deploy/ps26248-airgap/` (and archived inside `release/`)

---

## 1. Offline Verification Summary & Zero-External Guarantees

Automated inspection and isolated execution (`deployment.test.ts` & Phase 15 Clean-Env Check) verified that `deploy/ps26248-airgap/`:
1. **Zero runtime package downloads:** Bundles dereferenced production `node_modules/` with zero symlinks and zero `devDependencies`.
2. **Zero external map tiles or fonts:** Tactical sectors render cleanly via HTML5 Canvas + grid terrain models + bundled system monospace/sans stacks (`0` external Google Fonts or tile requests).
3. **Zero CDN-hosted JavaScript or CSS:** All styles (`index-*.css`) and React client code (`index-*.js`) serve locally from `./public` on the single Fastify origin with strict `Content-Security-Policy` blocking remote network loads.
4. **Zero runtime AI API dependencies:** Runs deterministically under `AI_ENABLED=false` (rule-based adaptive engine).
5. **Local SQLite WAL persistence (`node:sqlite`):** Built directly into Node.js (`v22.5+` / verified `v26.14.0`) requiring no external DB engine, Docker daemon, or internet license check.

---

## 2. Offline Target Transfer & Installation Steps

### Prerequisites on Target Air-Gapped Machine
- Pre-installed **Node.js `v22.5.0+`** (verified on **`v26.14.0`**) installed via signed offline OS installer or media.
- Local network interface or loopback adapter (`http://127.0.0.1:3001` or `http://<isolated-lan-ip>:3001`).

### Step-by-Step Deployment Procedure
1. **Verify Transfer Media Checksum:**
   Before transferring onto the isolated workstation/LAN, compare the SHA-256 checksum of the release archive / `RELEASE_MANIFEST.json` against [SHA256SUMS.txt](file:///e:/ps26248-2026/release/SHA256SUMS.txt).
2. **Extract Self-Contained Bundle:**
   Copy `deploy/ps26248-airgap/` cleanly onto target host (e.g., `/opt/ps26248` on Linux or `C:\ps26248` on Windows). Do **not** run `pnpm install` or `npm install` on the offline target.
3. **Create `.env` Configuration:**
   Copy `.env.example` to `.env` inside the extracted folder and set:
   ```env
   NODE_ENV=production
   PS26248_VERSION=1.15.0
   HOST=0.0.0.0
   PORT=3001
   DATABASE_PATH=./data/sim_trainer.db
   BACKUP_DIR=./data/backups
   BACKUP_RETENTION_COUNT=10
   AUTH_TOKEN_TTL_MS=86400000
   DSSC_DEFAULT_USER_PASSWORD=<STRONG_FACILITY_PASSCODE>
   AI_ENABLED=false
   ALLOW_ALL_ORIGINS=false
   ALLOWED_ORIGINS=http://192.168.10.10:3001
   STATIC_DIR=./public
   ```
   *(Replace `<STRONG_FACILITY_PASSCODE>` and `ALLOWED_ORIGINS` with your offline LAN station IP; private/LAN HTTP origins `10.x`, `172.16–31.x`, `192.168.x` and loopback are also permitted safely by Fastify CORS helper.)*
4. **Initialize Database & Seed Scenario Packs:**
   ```bash
   node scripts/db-init.mjs
   ```
   Expected JSON output confirms `"initialized": true`, `"schemaVersion": 8`, `"migrationsApplied": 8`, `"seededUsers": 8`.
5. **Start Offline Application:**
   - Windows: Run `start-server.bat` (or `node dist/index.js` inside `deploy/ps26248-airgap`).
   - Linux: Run `chmod +x start-server.sh stop-server.sh && ./start-server.sh` (or manage `node dist/index.js` via local `systemd`).
6. **Verify Health & Offline Operation:**
   ```bash
   node scripts/health-check.mjs
   ```
   Confirm `"status": "OPERATIONAL"`, `"database": "CONNECTED"`, `"airGapMode": true`, `"aiEnabled": false`, `"version": "1.15.0"`.
7. **Access UI Locally:** Open Chromium/Edge on a connected LAN client (`http://<server-lan-ip>:3001`) and confirm page loads cleanly with network adapter isolated from public internet.

---

## 3. Verified Air-Gap Operational Boundaries

- **Single-Host Capacity Limit:** Verified cleanly up to **50 concurrent users across 10 active simulation rooms** (`0` WS/HTTP errors). Multiple load-balanced server replicas sharing SQLite are not supported.
- **PDF Generation Method:** Print-to-PDF routes generate offline HTML `@media print` dossiers rendered cleanly via local browser `Print -> Save as PDF` rather than bundling external binary renderers.
- **Live Browser Check Advisory:** Static bundle zero-external-URL guarantees and isolated server health/API/WS E2E tests ran cleanly; interactive desktop Chrome click-through remains `Not verified` on the build host due to `DevToolsActivePort` missing.
