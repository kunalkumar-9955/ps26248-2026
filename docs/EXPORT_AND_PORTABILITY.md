# PS 26248: Data Export, Formats & Portability Governance

**Modules:** `apps/sim-server/src/routes/aar.ts`, `apps/sim-server/src/routes/admin.ts`, `apps/sim-server/src/routes/training.ts`, `apps/sim-server/src/routes/scenarios.ts`, `apps/web/src/components/AARModal.tsx`

---

## 1. Authorized Export Inventory

| Export Endpoint | Format & Safe Filename | Authorization Gate | Governance Headers & Verification |
| :--- | :--- | :--- | :--- |
| `GET /api/aar/:sessionId/print` | Printable HTML / PDF (`window.print()`) | Authorized Instructor or scoped session participant (`ADMIN` blocked without room assignment) | Classification banner + provenance versions + XSS escaping (`escapeHtml`) + `AAR_EXPORTED` audit. |
| `GET /api/aar/:sessionId/csv` | CSV (`DSSC_AAR_<id>.csv`) | Same (`429` `exportRateLimiter`) | `escapeCsv` formula-injection neutralization (`'=` prefix) + `CALCULATION/SCENARIO/CURRICULUM/ADAPTIVE` metadata + `AAR_EXPORTED` audit. |
| `GET /api/aar/:sessionId/json` | JSON (`DSSC_AAR_<id>.json`) | Same (`429` `exportRateLimiter`) | `exportVersion: 'ps26248-export-v1.0'`, `X-PS26248-Classification: RESTRICTED`, `exportDigestSha256`, `AAR_EXPORTED` audit. |
| `GET /api/admin/audit/export` | JSON / CSV (`DSSC_AUDIT_LEDGER.json\|csv`) | `ADMIN` ONLY (`429` `exportRateLimiter`) | Includes live `chainVerificationAtExport` + `exportDigestSha256`, verifiable offline or via `POST /api/admin/audit/verify-export`, emits `AUDIT_EXPORTED`. |
| `GET /api/training/history/export` | JSON (`DSSC_TRAINING_HISTORY_<id>.json`) | Own user OR `INSTRUCTOR` (`ADMIN` blocked from arbitrary trainee records) | `exportVersion`, `classification: RESTRICTED`, `exportDigestSha256`, emits `TRAINING_HISTORY_EXPORTED`. |
| `GET /api/training/curriculums/:id/export` | JSON (`DSSC_CURRICULUM_<id>.json`) | Published (all auth) or Draft (Staff); strips instructor guidance for trainees | `X-PS26248-Classification` (`RESTRICTED` vs `INTERNAL`), `exportDigestSha256`, emits `CURRICULUM_EXPORTED`. |
| `GET /api/scenarios/:id/export` | JSON (`ps26248-scenario-<id>.json`) | Directing Staff / `ADMIN` (`MANAGE_SCENARIOS`) | `X-PS26248-Classification: INTERNAL`, `X-PS26248-Export-Sha256`, emits `SCENARIO_EXPORTED`. |
