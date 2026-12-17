# PS 26248: Remaining Work & Unblocking Prerequisites (Post-Phase 15)

**Project:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer (`v1.15.0`)  
**Date:** 2026-12-08

---

## 1. Release-Blocking Unverified Verification Item

1. **Live Interactive Desktop Browser & Screen-Reader Walk-Through (`RELEASE BLOCKED`):**
   - **Blocking Environment Cause:** Chrome DevTools MCP could not connect on the build host (`ENOENT: no such file or directory, open 'C:\Users\kunal\AppData\Local\Google\Chrome\User Data\DevToolsActivePort'`).
   - **Unblocking Action:** Run `deploy/ps26248-airgap/start-server.bat` (or target host `start-server.sh`) and execute steps 1–23 of [FINAL_DEMO_SCRIPT.md](file:///e:/ps26248-2026/docs/FINAL_DEMO_SCRIPT.md) manually in Chromium/Edge alongside NVDA/Windows Narrator accessibility verification. Once clean visual, Canvas, modal focus, print-PDF preview, and keyboard checks are confirmed, upgrade release disposition from `RELEASE BLOCKED` to `RELEASE READY WITH DOCUMENTED LIMITATIONS`.

---

## 2. Institutional Pre-Deployment Operational Actions

1. Replace default/empty `DSSC_DEFAULT_USER_PASSWORD` inside production `.env` before initializing production SQLite (`node scripts/db-init.mjs`) and rotate initial user passcodes.
2. Deploy local institutional reverse-proxy TLS termination (`https://` / `wss://`), restrict `ALLOWED_ORIGINS`, and configure OS host firewall rules.
3. Establish off-host WORM storage archival for `GET /api/admin/audit/export` digests and scheduled `node scripts/backup-cli.mjs create` backups.
4. Obtain independent DSSC / MoD Records, Legal, and Information Assurance security approvals before live academy roll-out.
