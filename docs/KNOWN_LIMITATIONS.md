# PS 26248: Consolidated Known Limitations & Boundaries (Post-Phase 14)

**Project:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Date:** 2026-12-08

This document records every technical, operational, security, verification, and scope boundary verified through Phase 14 without omissions or overstatement.

---

## 1. Live Verification & Test Coverage Boundaries

1. **Interactive Desktop Browser GUI Verification Blocked on Build Host (`Not verified`):**
   - Across Phases 8–14, Chrome DevTools MCP could not attach on the build workstation (`ENOENT: DevToolsActivePort` missing at `C:\Users\kunal\AppData\Local\Google\Chrome\User Data\DevToolsActivePort`).
   - React components, accessibility attributes, localization strings, UI perspective filtering, and offline Vite static bundling (`deploy/ps26248-airgap/public/`) were verified automatically via Vitest SSR DOM tests (`15` tests across `5` files) and TypeScript/Vite compilation. Live Chrome mouse/keyboard clicks, Canvas pan/zoom responsiveness, WebSocket reconnect UX states, print dialog layout (`window.print()`), and physical screen-reader AT traversal must be executed manually or with Chrome remote debugging enabled (`chrome://inspect/#remote-debugging`) before operational roll-out.
2. **No Independent Penetration Test or Statutory Compliance Accreditation:**
   - Security verification rests on internal code inspection plus `security_audit.test.ts` and `phase14_acceptance_e2e.test.ts` (15-vector suite). Zero external red-team penetration test, statutory legal certification (GDPR/MoD/ISO-27001), or formal Authorization to Operate (ATO) is claimed.

---

## 2. Architecture & Scalability Boundaries

1. **Single-Node Architecture Only (Multi-Node Clustering Not Supported):**
   - PS 26248 runs as a single Node.js process paired with local built-in `node:sqlite` (`WAL`, `busy_timeout = 8000`). Active rooms (`SessionManager`), socket maps (`roomSockets`), and rate limiters live in process memory. Load-balancing across multiple processes or physical servers would cause split-brain room state and `SQLITE_BUSY` contention.
2. **Verified Concurrency Ceiling:**
   - Automated multi-client load benchmarks verified clean execution up to **50 concurrent authenticated users across 10 active simulation rooms** (`0` WS/HTTP errors, `p95 = 394.72 ms`) and **12 simultaneous forced reconnects across 25 active clients** (`12/12` recovered cleanly). Workloads significantly above `50–75` simultaneous users or simultaneous mass-login bursts (`>50` scrypt logins in the same second on modest LAN hardware) are unverified and may hit login CPU queuing.
3. **In-Memory Rate Limiter Persistence:**
   - All API/WS rate limiters (`apps/sim-server/src/auth/crypto.ts`) store fixed/sliding windows in process RAM and reset on server restart.
4. **Hard Crash (`SIGKILL`) vs Graceful Flush Boundary:**
   - `SIGINT`/`SIGTERM` calls `gracefulShutdownFlush()` (`0` committed tick loss). An abrupt power loss / `SIGKILL` recovers cleanly to the latest committed SQLite WAL tick/snapshot with affected rooms set to `PAUSED` until participants sync cleanly via `REQUEST_SYNC`.

---

## 3. Data Governance, Exports & Air-Gap Deployment Limitations

1. **OS-Root Threat Model for Local SQLite Audit Logs:**
   - Application APIs block `PUT/PATCH/DELETE` (`403`), and SHA-256 hash chaining + monotonic `seq_num` detects deleted, reordered, or edited audit rows at application/verification time. However, an attacker with OS root filesystem permissions could replace the entire `.db` file offline unless operators periodically export signed audit bundles (`GET /api/admin/audit/export`) and preserve `headSeqNum` + `headHash` + `exportDigestSha256` on external WORM / read-only media.
2. **Printable HTML Dossier vs Native Server PDF Rendering:**
   - To remain dependency-free inside air-gapped environments (no headless Chromium / native PDF binaries), `/api/aar/:sessionId/print` outputs a self-contained `@media print` HTML report using the user's browser `Print to PDF` engine.
3. **Rule-Based Deterministic Adaptation Under `AI_ENABLED=false`:**
   - All adaptive difficulty adjustments operate via rule-based deterministic thresholds (`packages/engine/src/adaptive.ts`). Optional external LLM augmentation paths are disabled cleanly (`AI_ENABLED=false`) in air-gapped configuration (`deploy/ps26248-airgap/`) and not bundled as local weights.
4. **Institutional Prerequisites Required Prior to Deployment:**
   - Override `DSSC_DEFAULT_USER_PASSWORD` cleanly (do not deploy with default `dssc2026` classroom credentials).
   - Terminate TLS (`https://` / `wss://`) at an institutional LAN reverse proxy.
   - Establish institutional DSSC/MoD approval for classification banners (`INTERNAL`/`RESTRICTED`/`INSTRUCTOR_ONLY`), statutory retention durations (`retention_policies`), and legal-hold authorities (`retention_holds`).
