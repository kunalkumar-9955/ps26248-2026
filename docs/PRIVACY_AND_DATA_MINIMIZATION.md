# PS 26248: Privacy & Data Minimization Policy

**Document ID:** PS26248-GOV-05  
**Scope:** PS 26248 Local/Air-Gapped Training Deployment

---

## 1. Personal Information Collected & Functional Justification

| Data Element | Stored Table | Operational Necessity | Minimization Control |
| :--- | :--- | :--- | :--- |
| **`id`** (`usr-...`) | `users` + foreign keys | Stable internal relational key across decisions, rooms, and audits | Decouples tactical telemetry from changing display names. |
| **`username`**, **`rank`**, **`display_name`** | `users` | Roster attribution in classroom debriefs & faculty sign-off sheets | **Zero extraneous civil PII stored:** application never collects email addresses, telephone numbers, home addresses, biometrics, or national identity numbers. |
| **`default_role`**, **`system_role`**, **`preferred_lang`** | `users` | RBAC enforcement & bilingual EN/HI UI | Language preference restricted to enum `'en' | 'hi'`. |
| **`password_hash`**, **`salt`**, token digest | `users`, `auth_tokens` | Scrypt salted password verification & revocable bearer auth | Strictly excluded from all user list APIs, logs (`[REDACTED]`), and AAR/audit exports. |
| **Tactical Commands & Rationales** | `decisions`, `messages`, `diagnoses`, `probe_responses` | Pedagogical evaluation, replay sync & AAR scoring | Attributed to `userId` and functional tactical role (`HQ_COMMANDER`, etc.). |
| **`ip_address`** | `audit_logs` | Security investigation of failed login bursts & rate limiters | Recorded only inside restricted `audit_logs`; excluded from simulation `sim_events` and trainee AARs. |

---

## 2. Log Scrubbing & Data Correction Workflows

- **Log Redaction:** `sanitizeLogData()` in [logger.ts](file:///e:/ps26248-2026/apps/sim-server/src/logger.ts) strips any field matching `/password|pass|token|secret|authorization|cookie|hash|salt|credential|apiKey|privateKey/i` and masks bearer strings/query parameters in URLs before writing console logs or `audit_logs`.
- **Self-Service Correction (`PATCH /api/auth/me/profile`):** Authenticated officers can update inaccurate `displayName`, `rank`, or `preferredLang` (`USER_PROFILE_SELF_CORRECTED`), with `systemRole`/`defaultRole` modifications blocked (`403`).
- **Administrator Account Governance (`POST /api/admin/users`, `PATCH /api/admin/users/:id`):** Administrators provision accounts and correct `displayName`, `rank`, `defaultRole`, `systemRole`, or deactivate departed personnel (`isActive: false`), immediately revoking all active tokens while retaining attribution integrity.
- **Authority Approval Pending:** Formal statutory retention periods, cross-enclave GDPR/institutional data-protection officers' schedules, and classification caveats require written sign-off from DSSC / MoD Records & Information Assurance authorities prior to live deployment.
