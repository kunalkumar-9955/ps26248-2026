# PS 26248: Administrator Operations & Monitoring Manual

**Component:** `apps/sim-server/src/routes/admin.ts`, `src/logger.ts`, `src/ws.ts` (`wsMonitor`), `apps/web/src/components/AdminOpsModal.tsx`  
**Authorized Role:** `systemRole === 'ADMIN'` exclusively (all `/api/admin/*` endpoints return `403` for `INSTRUCTOR`, `TRAINEE`, and `OBSERVER`)

---

## 1. Operational Dashboard Capabilities (`AdminOpsModal.tsx`)

Accessible to authenticated `ADMIN` users (default seeded administrator username: `admin`) via the **ADMIN OPS** button in the top command header.

### Tab 1: Health & Configuration
- **Application & Server Status:** Deployment name, `version`, `nodeVersion`, `platform`/`arch`, `uptimeSeconds`, `OPERATIONAL` / `DEGRADED` status, active WebSocket count, rejected WS auth count, RSS / Heap memory MB, and `airGapMode: true` / `aiEnabled` status.
- **Database Status:** Connection health (`SELECT 1`), journal mode (`WAL` / `MEMORY`), `schemaVersion` vs `latestSchemaVersion` (`v3`), applied migration list, and live record counts (`users`, `custom_scenarios`, `rooms`, `sessions`, `sim_events`, `decisions`, `aar_reports`).
- **Storage Telemetry:** Primary DB file size (`dbBytes`), WAL file size (`walBytes`), backup repository usage (`backupBytes`), and host free disk bytes (`fs.statfsSync`).
- **Backup Summary & Runtime Configuration:** Backup count on disk, timestamp of last verified backup, retention setting (`BACKUP_RETENTION_COUNT`), bind host/port, token TTL hours, and CORS configuration status (secrets/passwords/tokens omitted).

### Tab 2: Rooms, Users & Sessions
- Live multiplayer room roster summary (`activeRoomsCount`, `onlineParticipantsCount`), per-room join codes, status (`LOBBY`/`RUNNING`/`PAUSED`), online participant counts, and active/completed simulation sessions with current tick progress and active WS client counts.

### Tab 3: SQLite Backup & Recovery
- Create new timestamped backups with custom operator notes.
- Trigger on-demand SQLite integrity verification (`PRAGMA integrity_check` + SHA-256 + schema validation).
- Execute confirmed database restores with automatic pre-restore safety snapshot protection.
- Delete obsolete manual backups cleanly.

### Tab 4: Errors & Audit Trail
- Displays recent bounded security & system warnings/errors (`logger.getRecentErrors`), structured operational log stream (`GET /api/admin/logs`), and SQLite `audit_logs` summaries.

---

## 2. Structured Logging Architecture (`apps/sim-server/src/logger.ts`)

Every backend component (`SERVER`, `DB`, `WS`, `SIM_ENGINE`, `AUTH`, `BACKUP`, `ADMIN`, `API`, `ROOM`, `SCENARIO`, `AAR`) logs structured JSON events with:
- `timestamp`: ISO-8601 UTC timestamp
- `severity`: `'INFO' | 'WARN' | 'ERROR' | 'SECURITY' | 'AUDIT'`
- `component`: subsystem identifier
- `eventType`: stable machine-readable event code (e.g., `SERVER_STARTED`, `WS_CONNECTED`, `WS_SESSION_EXPIRED`, `PERMISSION_DENIED`, `BACKUP_CREATED`, `BACKUP_RESTORED`, `UNHANDLED_SERVER_ERROR`)
- `correlationId`: UUID propagated via `X-Correlation-Id` HTTP header
- `sessionId` (optional): associated exercise session ID
- `message` & `details`: safe contextual metadata

### Mandatory Secret Redaction Guarantees
- `sanitizeLogData()` recursively replaces values under keys matching `(password|pass|token|secret|authorization|cookie|hash|salt|credential|apiKey|privateKey)` with `[REDACTED]`.
- `sanitizeMessageText()` and `sanitizeUrlForLog()` strip inline `Bearer ...` headers and sensitive URL query params (`?token=...`, `?password=...`, etc.) before log entry storage or stdout emission.
- Error objects pass through `toSafeErrorDetails()` so stack traces and internal SQL/filesystem internals are never returned to API clients.
- `logger` maintains fixed-size in-memory circular buffers (`maxRecentEntries = 250`, `maxRecentErrors = 100`) to guarantee bounded memory over long deployments.
- Setting `LOG_STREAM=stderr` routes logs to stderr so standalone maintenance CLIs (`db-init.mjs`, `backup-cli.mjs`) emit clean machine-parseable JSON on stdout.

---

## 3. Health Monitoring Utility

- **HTTP Probe:** `GET /health` returns HTTP `200` with `{ status: 'OPERATIONAL', database: 'CONNECTED', wsConnections, airGapMode: true, aiEnabled, version, timestamp }`, or HTTP `503` if database connectivity fails. It exposes zero sensitive user/room/file path telemetry to unauthenticated callers.
- **CLI Utility:** `node scripts/health-check.mjs` probes local `127.0.0.1:$PORT/health` and exits `0` when operational or `1` when unhealthy/unreachable.
