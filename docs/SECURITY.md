# PS 26248: Security Architecture & Trust Boundary

**Department:** Ministry of Defence / Defence Services Staff College (DSSC)  
**Classification:** SECRET // NOFORN (Simulated)  
**Document Revision:** 2.0 (Phase 4 Multiplayer & Role Security)

---

## 1. Trust Boundary & Threat Model

The application operates in an air-gapped, offline military training environment (DSSC Wellington War Gaming Wing). No external CDNs, cloud authentication services, or third-party analytical endpoints are permitted.

### Core Security Tenets
1. **Never Trust Client Role Claims:** Client-supplied `x-user-role`, URL query parameters, or Socket.io event fields are treated as untrusted hints. Every privileged action resolves identity and authorization server-side from active database records.
2. **Per-Player Information Isolation:** Ground truth (true unit positions, unjammed telemetry, adversarial inject triggers) is strictly isolated to Directing Staff (`WHITE_CELL_DIRECTOR`). Trainees receive only degraded belief tracks with sensor error ellipses and their delivered messages.
3. **Defense-in-Depth Authentication:** Cryptographic 24-hour session tokens (`crypto.randomBytes(32)`) with secure scrypt password hashing (`scryptSync`) and sliding-window brute-force rate limiters on login and room joins.
4. **Audit Logging:** All privileged mutations (room creation, exercise start, role reassignment, adversarial injects, member kicks) are recorded with timestamps, user IDs, and target IDs into the SQLite `audit_logs` table.

---

## 2. Role & Permission Matrix

| Role | Room Management | Exercise Control | Adversarial Injects | Ground Truth View | Tactical Orders | Diagnosis & Probes |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **WHITE_CELL_DIRECTOR** / **INSTRUCTOR** | Full (Create, Close, Assign Roles) | Full (Start, Pause, Step, Speed) | Full | Full Unfiltered | Restricted (Exercise controller, not tactical actor) | Read Evaluation |
| **HQ_COMMANDER** (Trainee) | Member Only | None | Prohibited (403) | Prohibited (403) | Permitted (Joint HQ directives) | Evaluated |
| **LAND_COMMANDER** (Trainee) | Member Only | None | Prohibited (403) | Prohibited (403) | Permitted (Strike corps orders) | Evaluated |
| **AIR_CONTROLLER** (Trainee) | Member Only | None | Prohibited (403) | Prohibited (403) | Permitted (Air wing tasks) | Evaluated |
| **MARITIME_OFFICER** (Trainee) | Member Only | None | Prohibited (403) | Prohibited (403) | Permitted (Fleet maneuvers) | Evaluated |
| **CYBER_EW_SPECIALIST** (Trainee) | Member Only | None | Prohibited (403) | Prohibited (403) | Permitted (EW countermeasures) | Evaluated |
| **OBSERVER** | Member Only | None | Prohibited (403) | Prohibited (403) | Prohibited (Read-only) | Prohibited |
| **ADMIN** | System Config, User Management | Audit Review | Prohibited | Prohibited | Prohibited | Read-only |

---

## 3. Server-Enforced Route Protections

| Endpoint | Method | Required Role / Privilege | Server Enforcement Mechanism |
| :--- | :---: | :---: | :--- |
| `/api/rooms` | POST | `INSTRUCTOR` or `WHITE_CELL_DIRECTOR` | `requireAuth` + `checkPermission(user, 'CREATE_ROOM')` |
| `/api/rooms/:id/start` | POST | Room Creator or `WHITE_CELL_DIRECTOR` | Server checks room creator & assigned role |
| `/api/rooms/:id/assign-role` | POST | Room Creator or `INSTRUCTOR` | Server checks room membership & creator ID |
| `/api/sessions/:id/inject` | POST | `WHITE_CELL_DIRECTOR` | Strict `requireAuth` + token validation; returns 403 Forbidden for trainees |
| `/api/sessions/:id/start`, `pause`, `step`, `speed` | POST | `WHITE_CELL_DIRECTOR` / `INSTRUCTOR` | Strict `requireAuth` + token validation; returns 403 Forbidden for trainees |
| `/api/replay/:sessionId/state` | GET | `WHITE_CELL_DIRECTOR` (for Ground Truth) | Token verified; defaults strictly to `OBSERVER`; non-directors receive role-isolated belief state; 403 on unauthorized ground truth |
| `/api/decisions/:sessionId` | POST | Trainees only (`HQ_COMMANDER`, etc.) | Token verified; `OBSERVER` strictly barred with 403 Forbidden |
| `/api/diagnoses/:sessionId` | POST | Trainees only | Token verified; `OBSERVER` strictly barred with 403 Forbidden |
| `/api/messages/:sessionId/send` | POST | Trainees & Director | Token verified; `OBSERVER` strictly barred with 403 Forbidden |
| `/api/probes/:sessionId/respond` | POST | Trainees only | Token verified; `OBSERVER` strictly barred with 403 Forbidden |
| `/api/scenarios` (POST/PUT/Publish) | POST/PUT | `INSTRUCTOR` or `ADMIN` | `requireAuth` + permission check; returns 403 Forbidden for trainees |
| `ws://.../ws/session` | WS | Token Validated | Handshake authenticates token; resolves role from `room_members` table; non-director `SIM_START` / `INJECT_EVENT` rejected with `ERROR` |

---

## 4. Replay & Post-Mission Security

1. **Replay Perspective Isolation:** During historical replay, trainees are restricted to their own historical belief state, private messages, and perceived tracks at tick `N`.
2. **Ground Truth Confidentiality:** Only authenticated instructors may review the divergence comparison between historical ground truth and trainee perception.
3. **Masked Public Join Codes:** Public listings (`GET /api/rooms`) mask join codes (`******`) to non-members to prevent unauthorized room hopping.
4. **Observer Mutation Bar:** Both WebSocket and REST endpoints strictly reject observer mutations (`SUBMIT_ORDER`, `SUBMIT_DIAGNOSIS`, `SUBMIT_PROBE`, `SEND_MESSAGE`).

---

## 5. Automated Security Test Coverage

Automated tests in `tests/rooms.test.ts`, `tests/replay.test.ts`, `tests/scenarios.test.ts`, `tests/integration_e2e.test.ts`, and `tests/aar_analytics.test.ts` verify:
- Trainees cannot become instructors or trigger White Cell injects (403 Forbidden).
- Observers cannot issue orders, transmit radio comms, or answer probes (403 Forbidden).
- Trainees cannot retrieve ground truth entities in live, replay, or AAR decision reconstruction sessions (403 Forbidden / Redacted).
- Trainees cannot read private messages sent between other operational roles.
- Scenarios cannot be created, modified, or published without Instructor privilege (403 Forbidden).
- All security-sensitive actions are recorded with actor and timestamp in `audit_logs`.

---

## 6. Phase 7 AAR Analytics & Export Security Boundary

1. **Role-Enforced Individual Reports:** Trainees querying `/api/aar/:sessionId/individual/:role` can only access their assigned role's report. Accessing peer trainee reports returns HTTP 403 Forbidden. Instructors have unrestricted cross-role review authority.
2. **Decision Reconstruction Ground-Truth Redaction:** During decision-time state reconstruction (`/api/aar/:sessionId/decision/:decisionId`), ground truth is dynamically redacted to `[REDACTED: White Cell Director Authorization Required]` unless the authenticated caller possesses `INSTRUCTOR`, `ADMIN`, or `WHITE_CELL_DIRECTOR` credentials.
3. **Instructor Annotations Mutation Protection:** Only Directing Staff officers may execute `POST`, `PUT`, or `DELETE` on `/api/aar/:sessionId/annotations`. Trainee mutation requests are rejected with HTTP 403 Forbidden.
4. **Data Minimization on Exports:** Export endpoints (`/api/aar/:sessionId/csv`, `/api/aar/:sessionId/print`) enforce server-side data sanitization to prevent leaking private officer evaluations across classification boundaries.
5. **Zero Cloud / Offline Integrity:** AAR calculations, PDF print views, CSV generation, and scoring heuristics execute 100% locally on node without external web telemetry or cloud AI APIs.


