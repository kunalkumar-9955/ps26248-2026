# PS 26248: System Administrator & Operations Manual

**Application:** PS 26248 — Immersive Multi-Domain Decision-Making Trainer  
**Release Version:** `1.15.0` (`Schema v8`)  
**Audience:** System Administrators, Information Assurance Officers & Lab Operators (`ADMIN`)

---

## 1. Administrator Separation of Duties (Least Privilege)

In PS 26248, `ADMIN` governs infrastructure, accounts, backups, retention, and security auditing, and is **strictly separated cleanly** from classroom tactical execution (`P13` / `P14-DEF-01` verified):
- **Allowed for `ADMIN`:** System Overview (`#btn-admin-ops`), Account Provisioning & Deactivation (`/api/admin/users/**`), Online Backups & Restores (`/api/admin/backups/**`), Data Classification Catalog (`/api/admin/classification`), Retention Policies & Legal Holds (`/api/admin/retention/**`), and Audit Ledger Search / SHA-256 Chain Verification / Audit Export (`/api/admin/audit/**`).
- **Denied (`403`) for Non-Instructor `ADMIN`:** Inspecting private trainee AARs, submitting tactical orders/diagnoses/probes, or running classroom Play/Pause/Inject controls (unless separately enrolled with instructor/director privileges in an explicitly authorized room — header exercise controls remain hidden for `ADMIN` in UI).

---

## 2. Initial Setup, Configuration & Startup Validation

1. Configure `.env` cleanly from `.env.example` (standard deployment or air-gap bundle):
   - Set a strong classroom bootstrap password (`DSSC_DEFAULT_USER_PASSWORD`) **before** initializing SQLite.
   - Verify `AI_ENABLED=false` for air-gapped operation and restrict `ALLOWED_ORIGINS` (`ALLOW_ALL_ORIGINS=false`).
2. Initialize database & apply Schema v8 migrations:
   ```bash
   node scripts/db-init.mjs
   ```
3. Start server cleanly (`node dist/index.js`, `start-server.bat`, or `./start-server.sh`). On startup `validateRuntimeEnvironment()` checks valid port/host bounds, writable `DATABASE_PATH` & `BACKUP_DIR` paths, and logs structured security advisories if `NODE_ENV=production` still runs weak/default credential or CORS policies.

---

## 3. User Lifecycle & Role Governance (`AdminOpsModal` -> `GOVERNANCE`)

Open **Admin Ops** (`#btn-admin-ops`):
- **Provision Users (`POST /api/admin/users`):** Create new `INSTRUCTOR`, `TRAINEE`, `OBSERVER`, or `ADMIN` accounts with unique usernames, rank, display name, default station role, and password (`>= 6` characters, hashed via unique-salt `scrypt`).
- **Deactivate Accounts (`PATCH /api/admin/users/:id/status`):** Set `isActive: false` cleanly to immediately revoke all active bearer tokens and disconnect live WebSocket sessions without deleting historical audit/AAR links.
- **Rotate Seeded Passwords:** Replace default seed passwords immediately upon first install cleanly through `/api/admin/users` or direct password update administrative policies before trainees access the system.

---

## 4. Database Operations, Online Backups & Restore Recovery

PS 26248 uses Node's built-in `node:sqlite` (`DatabaseSync`) in **WAL mode** (`busy_timeout = 8000`) with automatic migrations (`v1 -> v8`).

### Manual Web UI Backup & Restore (`BACKUPS` Tab)
- Click **Create Online Backup** (`POST /api/admin/backups`) with optional operator notes — runs non-blocking SQLite WAL backup, computes SHA-256 digest, runs `PRAGMA integrity_check`, and enforces `BACKUP_RETENTION_COUNT`.
- **Restore Backup:** Always verify hash integrity first (`Verify`), type the exact restore confirmation (`confirmRestore: true`), and trigger restore (`POST /api/admin/backups/:filename/restore`). Server automatically saves a `-pre-restore.db` safety backup before replacing the live DB and rotates active session tokens cleanly (`401` forcing clean re-authentication).

### CLI Operations (`deploy/ps26248-airgap/scripts/backup-cli.mjs`)
When managing from shell / cron / Task Scheduler (prefer stopping the server cleanly before cold file-level maintenance or restore):
```bash
node scripts/backup-cli.mjs create "Nightly Pre-Exercise Backup"
node scripts/backup-cli.mjs list
node scripts/backup-cli.mjs verify <filename.db>
node scripts/backup-cli.mjs restore <filename.db> --confirm
node scripts/backup-cli.mjs cleanup
```

---

## 5. Hash-Chained Audit Review & Legal-Hold Retention

- **Verify Chain Integrity (`GOVERNANCE` Tab / `GET /api/admin/audit/verify`):** Confirms monotonic `seq_num`, zero hash mismatches (`HASH_MISMATCH`), zero gaps (`SEQ_GAP`), and unbroken `prev_hash` links across `audit_logs`.
- **Search & Export Audit Archive:** Filter by `eventId`, `actor`, `action`, `resourceId`, or `sessionId`, and periodically export **Signed Audit JSON** (`GET /api/admin/audit/export`) containing `headSeqNum`, `headHash`, and `exportDigestSha256`. Archive exported JSON bundles onto external **WORM / read-only storage** so physical OS-root database tampering can always be detected via `/api/admin/audit/verify-export`.
- **Retention Policies & Legal Holds:** Configure retention windows per resource type (`audit_logs` remains permanently protected from retention purge while sessions/simulations/messages respect holds). Create explicit **Legal Holds** (`retention_holds`) before investigations, always run dry-run **Preview** prior to executing confirmation-guarded purges (`CONFIRM RETENTION PURGE`).

---

## 6. Health Monitoring & Security Maintenance

- **Readiness & Health Endpoints:**
  - `GET /health` -> Returns HTTP `200`, `status: "OPERATIONAL"`, `database: "CONNECTED"`, `version`, `buildId`, `releaseDate`, `schemaVersion`.
  - `GET /readyz` -> Returns HTTP `200` when `schemaVersion >= 8`, plus `capacity` metrics (active WS sockets, sessions, events, memory) and crash-recovery summary.
  - CLI probe: `node scripts/health-check.mjs` (exits non-zero if unhealthy).
- **Security Maintenance Checklist:**
  - Never expose Node directly over untrusted public WAN; terminate HTTPS/WSS (`443`) on local LAN reverse proxy forwarding cleanly to `127.0.0.1:3001`.
  - Audit failed permission attempts (`result: 'FAILURE'` in `audit_logs` / `LOGS_ERRORS` tab) regularly for abnormal probing.
  - Never commit `.env` or `data/*.db*` files cleanly.
