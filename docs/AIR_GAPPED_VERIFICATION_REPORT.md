# PS 26248: Air-Gapped & Offline Deployment Verification Report

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Package Path:** `deploy/ps26248-airgap/` & `release/ps26248-v1.15.0/`  
**Release Archive:** `release/ps26248-v1.15.0-airgap.zip`

---

## 1. Offline Dependency & Runtime Hygiene Verification

1. **Local Monorepo Offline Lockfile Check (`BypassSandbox` host cache):**
   - Executed `pnpm install --frozen-lockfile --offline --ignore-scripts`: **Exit code `0` (`633 ms`, `pnpm v9.15.9`, all 6 workspace projects)**.
2. **Self-Contained Air-Gap Bundle Build (`node scripts/build-airgap-package.mjs`):**
   - Bundles compiled Fastify simulation server (`dist/`), compiled Vite React static bundle (`public/index.html`, `assets/index-*.js`, `assets/index-*.css`), dereferenced runtime `node_modules/` (zero devDependencies, zero workspace symlinks), CLI utilities (`scripts/{db-init,health-check,backup-cli}.mjs`), `.env.example`, and Windows/Linux `start-server` / `stop-server` scripts.
3. **Compiled Static Frontend URL Scan:**
   - Regex scan of every HTML/JS/CSS file under `deploy/ps26248-airgap/public/` (`Get-ChildItem ... Select-String 'https?://'`, verified verbatim on `assets/index-CDGngLJ-.js`): matched solely W3C XML/SVG/XHTML/MathML namespace literals and React's bundled static invariant error-decoder string — **zero runtime external HTTP fetches, zero CDN CSS/JS imports, zero Google Fonts, and zero external map tile endpoints**.
4. **AI Service Default Isolation:**
   - `AI_ENABLED=false` across `.env.example`, startup configuration, live `/health` output (`"airGapMode": true, "aiEnabled": false`), deterministic rule-based adaptive difficulty engine, and AAR generation. Zero cloud API keys are required.

---

## 2. Clean Bundle Initialization & Live Air-Gap Server Checks

- **Database Bootstrap:**
  - `node deploy/ps26248-airgap/scripts/db-init.mjs` executed against clean `deploy/ps26248-airgap/data/sim_trainer.db` -> `{ "initialized": true, "schemaVersion": 8, "migrationsApplied": 8, "seededUsers": 8 }`.
- **Standalone Production Startup & Health Check:**
  - Started `node deploy\ps26248-airgap\dist\index.js` on `http://127.0.0.1:3001`.
  - `node deploy/ps26248-airgap/scripts/health-check.mjs` -> `httpStatus: 200`, `"status": "OPERATIONAL"`, `"database": "CONNECTED"`, `"schemaVersion": 8`, `"expectedSchemaVersion": 8`, `"airGapMode": true`, `"aiEnabled": false`, `"version": "1.15.0"`, `"buildId": "ps26248-1.15.0-20261208"`.
- **Automated Deployment E2E Test (`apps/sim-server/tests/deployment.test.ts`):**
  - **Passed (`1/1`):** Executes isolated temp-directory database init, live `dist/index.js` server boot, LAN vs blocked external CORS rejection, `23`-step tactical simulation/replay/AAR workflow, restart recovery, and backup/restore CLI checks cleanly.
- **Live Edge Browser Offline Emulation (`verify_master_acceptance_browser.mjs`):**
  - Ran `4` independent browser contexts against the live air-gapped server on `127.0.0.1:3001` (`0` external requests, `0` console errors, `0` HTTP 5xx), plus simulated real CDP offline mode (`offline: true`) and reconnect recovery.

---

## 3. Prerequisites & Operator Deployment Notes

- **Target Host Requirement:** Node.js `>= 22.5.0` (verified on `v26.14.0`, built-in `node:sqlite`), zero external database daemon required, no internet connection required after copying `offline-airgap-bundle/` (or unzipping `ps26248-v1.15.0-airgap.zip`).
- **Required Production Security Configuration:** Set a non-default `DSSC_DEFAULT_USER_PASSWORD` inside `.env` prior to initial `db-init.mjs` (or rotate seeded credentials immediately), set `ALLOWED_ORIGINS` for institutional LAN clients, and front port `3001` with a local LAN reverse proxy providing TLS (`https://` / `wss://`).
