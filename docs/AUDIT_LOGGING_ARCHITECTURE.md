# PS 26248: Audit Logging & Integrity Verification Architecture

**Document ID:** PS26248-GOV-03  
**Modules:** `apps/sim-server/src/audit_hash.ts`, `apps/sim-server/src/audit_service.ts`, `apps/sim-server/src/db.ts` (Migration v8), `apps/sim-server/src/routes/admin.ts`

---

## 1. Audited Event Scope & Schema

Every persisted audit entry in `audit_logs` contains:
- `id` (`audit-<uuid>`) & monotonic `seq_num` (`INTEGER UNIQUE NOT NULL`)
- `created_at` (ISO-8601 UTC timestamp)
- `user_id` (actor identifier or `anonymous`), `actor_role`, `ip_address`
- `action` (`USER_LOGIN`, `USER_LOGIN_FAILED`, `USER_LOGIN_RATE_LIMITED`, `USER_LOGOUT`, `USER_CREATED`, `USER_PROFILE_CORRECTED`, `USER_PROFILE_SELF_CORRECTED`, `PERMISSION_DENIED`, `CROSS_ROOM_ACCESS_DENIED`, `ROOM_CREATED`, `ROOM_JOINED`, `ROLE_ASSIGNED`, `MEMBER_KICKED`, `ROOM_LEFT`, `ROOM_CLOSED`, `EXERCISE_STARTED`, `EXERCISE_PAUSED`, `SESSION_CREATED`, `SESSION_STARTED`, `SESSION_PAUSED`, `SESSION_COMPLETED`, `INJECT_TRIGGERED`, `INSTRUCTOR_INTERVENTION`, `SIM_CONFIG_UPDATED`, `ADAPTIVE_CONFIG_UPDATED`, `ADAPTATION_PROPOSED`, `ADAPTATION_APPROVED`, `ADAPTATION_REJECTED`, `ADAPTATION_OVERRIDE`, `ADAPTATION_FROZEN`, `ADAPTATION_RESET`, `ADAPTIVE_INJECT_APPROVED`, `ADAPTIVE_INJECT_REJECTED`, `SCENARIO_*`, `CURRICULUM_*`, `REPLAY_ACCESSED`, `AAR_ACCESSED`, `AAR_EXPORTED`, `ANNOTATION_CREATED`, `ANNOTATION_UPDATED`, `ANNOTATION_DELETED`, `BACKUP_*`, `RETENTION_*`, `AUDIT_INTEGRITY_VERIFIED`, `AUDIT_EXPORTED`, `AUDIT_MODIFICATION_BLOCKED`)
- `resource_type`, `resource_id`, `session_id`, `room_id`, `result` (`SUCCESS` | `FAILURE`), `correlation_id`, `classification`
- `details_json`: scrubbed via recursive `sanitizeLogData()` so plaintext passwords, raw bearer tokens, hashes, salts, and authorizations are replaced with `[REDACTED]`.

---

## 2. Tamper-Evident Hash-Chaining Model & Honest Threat Model

- **Append-Only Serialization:** `auditService.record()` acquires `BEGIN IMMEDIATE` inside `withSqliteRetry()`, reads the latest `seq_num` + `record_hash` (`prev_hash = 'GENESIS'` for `seq_num = 1`), and computes a deterministic canonical SHA-256 `record_hash` (`computeAuditRecordHash` in [audit_hash.ts](file:///e:/ps26248-2026/apps/sim-server/src/audit_hash.ts)) covering every record field plus `prev_hash`.
- **Application-Layer Immutability:** Zero API endpoints allow modifying or deleting audit records. Any `PUT`, `PATCH`, or `DELETE` targeting `/api/admin/audit/:id` is rejected with `403` (even for `ADMIN`) and writes an `AUDIT_MODIFICATION_BLOCKED` entry.
- **Verification Capabilities (`GET /api/admin/audit/verify` & `POST /api/admin/audit/verify-export`):**
  1. Missing middle records -> detected via `SEQ_GAP` + `BROKEN_PREV_HASH`.
  2. Field tampering (`details_json`, `action`, `actor`, `timestamp`, `result`) -> detected via `HASH_MISMATCH`.
  3. Record reordering -> detected via `BROKEN_PREV_HASH` & `HASH_MISMATCH`.
  4. Tail truncation / whole-DB rollback -> detectable cleanly when cross-checking `expectedHeadSeq` & `expectedHeadHash` against externally stored export bundles (`exportDigestSha256`).
- **Explicit Threat-Model Limitation:** Because SQLite runs on host local storage, an OS administrator with physical disk access and SQLite write privileges can bypass application APIs to truncate the tail of `audit_logs` or replace the entire `.db` file unless cryptographic export digests (`headSeqNum`, `headHash`, `exportDigestSha256`) are replicated periodically to external write-once institutional media.
