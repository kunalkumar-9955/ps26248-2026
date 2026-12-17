# PS 26248: Governance & Security Incident Handling Procedure

**Document ID:** PS26248-GOV-06  
**Modules:** `apps/sim-server/src/audit_service.ts`, `apps/sim-server/src/retention_manager.ts`, `apps/sim-server/src/backup_manager.ts`, `apps/sim-server/src/auth/service.ts`

---

## 1. Detection Signals

1. **Audit Ledger Tampering / Integrity Failure:** `GET /api/admin/audit/verify` returns `valid: false` (`SEQ_GAP`, `BROKEN_PREV_HASH`, or `HASH_MISMATCH`), surfaced as **`TAMPER ALERT`** inside the Administrator Console Governance tab.
2. **Unauthorized Access Spikes:** Elevated 24-hour `FAILURE` counts (`USER_LOGIN_FAILED`, `USER_LOGIN_RATE_LIMITED`, `PERMISSION_DENIED`, `CROSS_ROOM_ACCESS_DENIED`, `AUDIT_MODIFICATION_BLOCKED`) in `GET /api/admin/overview` -> `governance`.
3. **Database Structural Anomaly:** `checkDatabaseIntegrity()` (`PRAGMA integrity_check` / `foreign_key_check`) returning non-`ok` or non-zero FK violations.

---

## 2. Containment & Investigation Protocol

1. **Preserve Evidence Immediately (`retention_holds`):** Place explicit holds on affected `SESSION`, `AAR`, `USER`, and `BACKUP` resources via `POST /api/admin/retention/holds` to guarantee zero accidental lifecycle deletion.
2. **Revoke Compromised Credentials:** Deactivate affected account(s) immediately via `PATCH /api/admin/users/:id` (`{ isActive: false }`), triggering immediate server-side token revocation (`authService.revokeAllUserTokens()`).
3. **Export Forensic Ledger:** Download `GET /api/admin/audit/export?format=json` and verify against prior external `exportDigestSha256` / `headSeqNum` / `headHash` anchors (`POST /api/admin/audit/verify-export`).
4. **Restore Known-Good Verified Backup (If Live DB Corrupt):** Execute `POST /api/admin/backups/:filename/verify` on candidate snapshot, then restore (`POST /api/admin/backups/:filename/restore` with `confirmRestore: true`, capturing automatic pre-restore safety snapshot cleanly).
5. **Post-Incident Verification:** Run `GET /api/admin/overview` (`databaseIntegrity.ok === true`) and `GET /api/admin/audit/verify` before resuming training exercises.
