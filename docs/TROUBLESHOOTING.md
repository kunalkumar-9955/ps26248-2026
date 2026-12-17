# PS 26248: Troubleshooting Guide

**Application:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer (`v1.15.0`)

---

## 1. Installation & Startup Failures

| Symptom / Error | Cause | Verified Resolution |
| :--- | :--- | :--- |
| `Error: Cannot find module 'node:sqlite'` | Node.js runtime older than `v22.5.0`. | Upgrade host Node.js to **v22.5+** (verified cleanly on **v26.14.0**). |
| `DEFAULT_PASSWORD_POLICY_ADVISORY` in logs on startup | `NODE_ENV=production` started with blank or default `DSSC_DEFAULT_USER_PASSWORD`. | Edit `.env` cleanly to set a strong `DSSC_DEFAULT_USER_PASSWORD` before provisioning classroom accounts, and rotate passwords on existing seed accounts. |
| `EACCES` / permission error opening `DATABASE_PATH` or `BACKUP_DIR` | Missing directory write privileges or locked file handles. | Verify OS user running `node dist/index.js` owns `./data` and `./data/backups`, and confirm paths are valid inside `.env`. |
| `EADDRINUSE: address already in use` on `PORT=3001` | Existing server instance or another service holds port `3001`. | Stop orphaned process (`stop-server.bat` / `stop-server.sh`) or update `PORT` inside `.env` cleanly. |

---

## 2. Authentication & Access Errors

| Symptom | Cause | Verified Resolution |
| :--- | :--- | :--- |
| **`401 Unauthorized`** after working earlier or after DB restore | Bearer token expired (`AUTH_TOKEN_TTL_MS`), server was restored to an earlier snapshot, or admin deactivated user. | Log out and re-authenticate cleanly via Login Modal. |
| **`403 Forbidden`** when `ADMIN` clicks tactical simulation / AAR endpoints | Intentionally enforced least-privilege separation (`P13` / `P14-DEF-01`). `ADMIN` cannot read private trainee AAR dossiers or act in rooms unless enrolled as `INSTRUCTOR`/`WHITE_CELL_DIRECTOR`. | Sign in with an `INSTRUCTOR` account for exercise facilitation/AAR grading, or use **Admin Ops** (`#btn-admin-ops`) for administration. |
| **`429 Too Many Requests`** on Login / Join / Export | Triggered fixed/sliding window rate limit (`PS26248_RATE_*_MAX` in `auth/crypto.ts`). | Wait 60 seconds cleanly; do not hammer login endpoints across shared NAT IPs without adjusting `PS26248_RATE_LOGIN_MAX` carefully for large cohorts. |

---

## 3. Networking, WebSockets & Browser CORS Issues

| Symptom | Cause | Verified Resolution |
| :--- | :--- | :--- |
| `CORS_ORIGIN_BLOCKED` on browser requests | Accessing server via a custom LAN DNS domain not listed in `ALLOWED_ORIGINS` (private IPs `10.x`, `172.16–31.x`, `192.168.x` work automatically). | Add your exact reverse-proxy URL (e.g. `https://trainer.dssc.lan`) to `ALLOWED_ORIGINS` in `.env` and restart server cleanly. |
| WebSocket closes immediately with code `4001` | Client attempted legacy `?token=` URL parameter or sent invalid/expired `AUTH` payload. | Ensure modern built frontend from `./public` is served (authenticates cleanly via `Sec-WebSocket-Protocol` / first-frame JSON `AUTH`). |
| Live map/datalink shows **`DATALINK OFFLINE`** briefly | Temporary Wi-Fi/LAN drop. | Wait 1–2s for automatic exponential-backoff reconnect (`reconnect: true` + `REQUEST_SYNC`), or click **Reconnect Now** on banner cleanly. Sibling stations keep running uninterrupted. |

---

## 4. Database, Backup & Scenario Authoring Issues

| Symptom | Cause | Verified Resolution |
| :--- | :--- | :--- |
| `Cannot publish scenario with blocking errors` | Missing BLUE entity, out-of-bounds unit (`x/y`), all links DOWN at tick 0, empty `probeSchedule.questions`, or weights outside `0.0–1.0`. | Switch to Scenario Editor **Validation** tab (`validateScenario`) and resolve every listed `BLOCKING` error cleanly before publishing. |
| `HASH_MISMATCH` / `SEQ_GAP` warning in Audit Verifier | `audit_logs` rows edited/deleted directly in SQLite outside app controls. | Export current chain (`GET /api/admin/audit/export`), compare offline WORM digest archives, investigate under incident response policy, and restore verified clean backup if required. |
| `SQLITE_BUSY` on CLI restore on Windows | Attempting raw CLI file restore while server process holds live DB open handles. | Stop running server cleanly first (`stop-server.bat` / `SIGTERM`), then run `node scripts/backup-cli.mjs restore <file> --confirm`, or use UI Admin **Backups** online restore endpoint cleanly. |
| AAR metric displays `UNAVAILABLE` instead of `0%` | Zero source telemetry records exist for that indicator (e.g., 0 SA probes triggered, 0 diagnoses submitted). | Expected design fidelity (`P7` / `P13` provenance): PS 26248 never fabricates placeholder zeroes when evidence is absent. |
