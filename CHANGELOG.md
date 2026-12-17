# Changelog — PS 26248 Immersive Multi-Domain Decision-Making Trainer

All notable verified milestones for this project are documented below under Semantic Versioning.

## [1.15.0] — 2026-12-08 (Phase 15: Final Deployment, Release Packaging & Project Handover)

### Added & Hardened
- Unified semantic release versioning (`1.15.0`) and build metadata (`ps26248-1.15.0-20261208`) across all monorepo workspaces, `@ps26248/config`, `/health`, `/api/admin/overview`, and the standalone `deploy/ps26248-airgap/` deployment bundle (`RELEASE_MANIFEST.json`).
- Startup environment validation (`validateRuntimeEnvironment()` in `apps/sim-server/src/index.ts`) checking port/host bounds, writable DB/backup storage paths, and production credential/CORS security advisories without exposing secret values.
- Production login hardening (`apps/web/src/components/LoginModal.tsx`): automatically hides development quick-select officer roster and default passcode hint in production bundles (`import.meta.env.PROD`) and initializes username blank.
- UI permission and classification polish (`apps/web/src/components/Header.tsx`, `SimulationContext.tsx`): removed non-instructor `ADMIN` simulation playback buttons (`START/PAUSE/STEP/COMPLETE`), aligned topbar classification badge (`RESTRICTED // DSSC`), and hardened WS URL resolution against unmounted hosts.
- Secret-free root configuration template (`.env.example`), hardened air-gap `.env.example`, `.gitignore` database guards, complete operations/training documentation (`USER_MANUAL.md`, `INSTRUCTOR_MANUAL.md`, `ADMIN_MANUAL.md`, `DEPLOYMENT_GUIDE.md`, `OFFLINE_DEPLOYMENT_GUIDE.md`, `MAINTENANCE_GUIDE.md`, `TROUBLESHOOTING.md`, `FINAL_DEMO_SCRIPT.md`), and checksummed `release/` staging directory.

### Schema Compatibility
- **SQLite Schema Version:** `8` (backward-compatible automatic forward migrations `v1 -> v8` inside `apps/sim-server/src/db.ts`).

---

## [1.14.0] — 2026-12-08 (Phase 14: System-Wide QA & Acceptance Testing)
- Fixed `6` defects (`P14-DEF-01`..`P14-DEF-06`): removed residual `|| access.isAdmin` tactical bypasses, added trainee replay perspective dropdown filtering, added unsaved curriculum/scenario `beforeunload` & inline modal confirmation guards, repaired `test:e2e`/`lint` workspace tooling, fixed optimistic `respondToProbe` clearing on failed HTTP requests, and guarded missing `entity.sensors` inside `DetectionEngine.runDetection`.
- Added 10-step acceptance exercise & 15-vector security regression suite (`phase14_acceptance_e2e.test.ts` & `phase14_ui_acceptance.test.tsx`).

## [1.13.0] — 2026-12-08 (Phase 13: Data Governance, Auditability & Compliance)
- Upgraded SQLite schema to **v8**: SHA-256 hash-chained append-only `audit_logs`, 5-tier data classification catalog, least-privilege `ADMIN` vs `INSTRUCTOR` separation, retention policies + legal holds (`retention_holds`), and AAR provenance tracking (`aar_provenance`).

## [1.12.0] — 2026-12-08 (Phase 12: Multiplayer Scalability & High Availability)
- Upgraded SQLite schema to **v7**, moved scrypt password verification off the event loop (`verifyPasswordAsync`), added `/readyz`, bounded `EventStore`, WS ping/pong/disconnect/idempotency (`idempotency_records`), and verified 50-user multi-room concurrency cleanly.

## [1.11.0] — 2026-12-08 (Phase 11: Adaptive Simulation Intelligence)
- Added deterministic rule-based difficulty adaptation (`AI_ENABLED=false` default), cooldown/freeze/override instructor controls, historical difficulty reconstruction in replay, and adaptive feedback in AAR.

## [1.10.0] — 2026-12-08 (Phase 10: Accessibility & Bilingual Localization)
- Added complete English/Hindi (`en`/`hi`) localization with persisted `users.preferred_lang` (`PATCH /api/auth/me/language`), WCAG 2.2 AA high-contrast styles, reduced-motion controls, and ARIA live announcers.

## [1.9.0] — 2026-12-08 (Phase 9: Training Packs & Curriculum Versioning)
- Added 5 multi-domain DSSC training scenario packs, Curriculum Builder with immutable published versions, briefings, and objective longitudinal tracking.

## [1.8.0] — 2026-12-08 (Phases 1–8: Core Architecture, Hardening & Air-Gap Deployment)
- Built deterministic `@ps26248/engine`, Fastify + `ws` server, WAL event sourcing/replay, scrypt + token auth, scenario authoring studio, 10-metric Process-vs-Outcome AAR, online WAL backups, and `scripts/build-airgap-package.mjs`.
