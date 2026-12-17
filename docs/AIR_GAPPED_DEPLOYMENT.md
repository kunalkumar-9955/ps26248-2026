# PS 26248: Air-Gapped & Offline LAN Deployment Guide

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Package Version:** `1.8.0-phase8`  
**Bundle Location:** `deploy/ps26248-airgap/` (`pnpm build:airgap`)

---

## 1. Air-Gap Compliance Summary

Runtime inspection and production bundle scanning confirm zero external network dependencies:
- **Zero CDN JS/CSS:** All React 18, Lucide icons, Vite bundles (`dist/assets/index-*.js`, `dist/assets/index-*.css`), and HTML (`public/index.html`) are bundled locally.
- **Zero External Fonts:** Removed Google Fonts (`fonts.googleapis.com`, `fonts.gstatic.com`) from `apps/web/index.html` and `apps/web/src/index.css`; replaced with self-contained system monospace/tactical font stacks.
- **Zero External Map Tiles / Cloud Auth / Remote AI:** Tactical map renders deterministically via local HTML5 Canvas; authentication and tokens run purely locally against SQLite; `AI_ENABLED` defaults to `false` across server startup, AAR metadata, and `.env.example`.
- **Single-Origin Production Architecture:** `apps/sim-server` (`src/app.ts`) serves the compiled frontend directly from `public/` (`STATIC_DIR=./public`) via `@fastify/static`, eliminating separate Vite/nginx servers in air-gapped deployments.

---

## 2. Deployment Bundle Structure (`deploy/ps26248-airgap/`)

Generated deterministically from clean workspace builds using `node scripts/build-airgap-package.mjs` (`17.14 MB`, `3,742` files, zero `devDependencies`, zero workspace symlinks):

```
deploy/ps26248-airgap/
├── dist/                      # Compiled ESM sim-server (@ps26248/sim-server)
├── public/                    # Compiled Vite React production UI (index.html + assets/)
├── node_modules/              # Dereferenced runtime dependencies + compiled @ps26248/{schema,config,engine}
├── data/
│   └── backups/               # SQLite database (WAL) and verified backup storage directory
├── scripts/
│   ├── db-init.mjs            # Standalone SQLite initialization & migration CLI
│   ├── health-check.mjs       # Local HTTP health & readiness check CLI
│   └── backup-cli.mjs         # Offline backup create / list / verify / restore / cleanup CLI
├── .env.example               # Documented offline configuration template
├── package.json               # Standalone ESM entry metadata & npm scripts
├── start-server.bat           # Windows startup script (DB init + daemon launch + health check)
├── stop-server.bat            # Windows graceful stop script
├── start-server.sh            # Linux/UNIX startup script
├── stop-server.sh             # Linux/UNIX SIGTERM shutdown script
└── README_AIRGAP_DEPLOY.md    # Operator quick-start reference
```

---

## 3. Prerequisites on Target Air-Gapped Machine

1. **Node.js v22.5+** with built-in `node:sqlite` (tested and verified on **Node.js `v26.14.0`**).
2. **NO** internet access, **NO** `pnpm` / `npm` registry access, and **NO** external database daemon required.
3. TCP port `3001` (or configured `PORT`) open on the training LAN interface for multi-workstation browser/WebSocket connectivity.

---

## 4. Exact Installation & Startup Commands (Fresh Machine)

```powershell
# 1. Copy deploy/ps26248-airgap to an isolated target directory, e.g. C:\ps26248-prod
Copy-Item -Recurse deploy\ps26248-airgap C:\ps26248-prod
cd C:\ps26248-prod

# 2. Configure runtime environment (.env)
Copy-Item .env.example .env
# Edit DSSC_DEFAULT_USER_PASSWORD, PORT, HOST, ALLOWED_ORIGINS as required

# 3. Initialize SQLite database & run all schema migrations (v1 -> v3)
node scripts/db-init.mjs

# 4. Start production server & verify health
.\start-server.bat
# Or run directly in foreground:
# node dist/index.js

# 5. Verify operational health (exit 0 when OPERATIONAL)
node scripts/health-check.mjs

# 6. Graceful shutdown
.\stop-server.bat
```

On Linux air-gapped servers:
```bash
cd /opt/ps26248-prod
cp .env.example .env
chmod +x start-server.sh stop-server.sh
./start-server.sh
```

---

## 5. Configuration Environment Variables (`.env`)

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `HOST` | `0.0.0.0` | Network interface bind address (`0.0.0.0` enables LAN multiplayer) |
| `PORT` | `3001` | HTTP + WebSocket + Static UI port |
| `DATABASE_PATH` | `./data/sim_trainer.db` | SQLite WAL file path (`:memory:` only for tests) |
| `BACKUP_DIR` | `./data/backups` | Verified SQLite backup directory |
| `BACKUP_RETENTION_COUNT` | `10` | Maximum retained manual backups (1–1000) |
| `AUTH_TOKEN_TTL_MS` | `86400000` | Bearer token expiration lifetime (default 24h) |
| `DSSC_DEFAULT_USER_PASSWORD` | `dssc2026` | Initial password used when seeding default accounts (override in production!) |
| `AI_ENABLED` | `false` | Optional AI hooks (strictly `false` by default; simulation works 100% deterministically without AI) |
| `ALLOWED_ORIGINS` | `""` | Comma-separated additional allowed browser origins (RFC1918 LAN & `localhost` permitted automatically) |
| `ALLOW_ALL_ORIGINS` | `false` | Set `true` only if behind trusted non-RFC1918 intranet proxies |
| `STATIC_DIR` | `./public` | Directory serving built frontend assets |

---

## 6. Fresh-Machine Verification Summary

Verified programmatically inside an isolated temporary OS directory (`tests/deployment.test.ts`) with zero monorepo files and no network registry access:
- Standalone `node scripts/db-init.mjs`, `node dist/index.js`, `node scripts/health-check.mjs`, and `node scripts/backup-cli.mjs` all succeeded cleanly.
- Verified static frontend HTTP delivery, security headers (`X-Frame-Options: DENY`, `nosniff`, CSP), LAN CORS (`192.168.x.x` allowed; external internet origin blocked), and full 23-step simulation -> degradation -> PACE -> decision -> diagnosis -> SAGAT -> replay -> AAR -> CSV/HTML -> server restart -> backup -> restore workflow.
- **Known Environment Limitation on Packaging Host:** Reproducible bundle generation (`scripts/build-airgap-package.mjs`) requires prior `pnpm -r build` so `packages/*/dist`, `apps/sim-server/dist`, and `apps/web/dist` are current. Live Chrome DevTools UI check on this host remains pending Chrome remote debugging enablement.
