# PS 26248: WebSocket Reliability & Reconnect Architecture

**Modules:** `apps/sim-server/src/ws.ts`, `apps/sim-server/src/session_manager.ts`, `apps/sim-server/src/room_manager.ts`, `apps/web/src/context/SimulationContext.tsx`

---

## 1. Connection Lifecycle & Authentication Hardening

1. **Zero Query-String Tokens (`ws.ts`):** Connections supplying `?token=...` in the upgrade URL are rejected immediately with WebSocket close code `4001` and logged under `wsMonitor.onAuthFailure('QUERY_TOKEN_FORBIDDEN', ...)`. Authentication tokens travel solely via `Authorization` / `X-Auth-Token` headers or the post-connect `{ type: 'AUTH', token, roomId, sessionId, reconnect }` JSON handshake frame within a 5-second timeout window.
2. **Server-Resolved Role & Room Isolation:** Server resolves membership and assigned role via `roomManager.getRoom()` and `resolveSessionAccess()`, ignoring any client-attempted role claims and blocking unauthorized rooms/sessions with close `4003` / `4004`.
3. **Mid-Session Token Revocation Guard:** Incoming frames verify `authService.verifyToken(activeToken)` so revoked or expired logins close immediately (`4001` / `SESSION_EXPIRED`).

---

## 2. Heartbeat Sweep & Stale Socket Eviction

- **Server Heartbeat (`ws.ts`):** Every `WS_HEARTBEAT_INTERVAL_MS` (default `25,000 ms`, configurable `>= 1,000 ms`), the heartbeat timer pings every tracked open socket and checks its `isAlive` flag reset by the WS `pong` event and inbound messages. Unresponsive half-open sockets are evicted via `forceClose(4008, 'Heartbeat timeout')`, updating `roomManager` online presence cleanly and incrementing `wsMonitor.heartbeatsFailed`. The timer clears cleanly in Fastify's `onClose` hook.
- **Duplicate / Zombie Socket Replacement on Reconnect:** When a client reconnects (`reconnect: true` in `AUTH`), existing sockets matching the same `(userId, verifiedRole)` inside `roomSockets` and `session.clients` are evicted immediately with close code `4009` (`Superseded by reconnecting session`) before registering the new socket, preventing ghost roster counts or duplicate `BELIEF_TICK` broadcasts.
- **Clean Memory Cleanup:** `roomSockets` deletes empty room maps on final client disconnect, and `roomManager.userLastSeen` enforces an upper bound of `5,000` tracked entries.

---

## 3. Sequence Ordering, Sync Recovery & Idempotency

| Mechanism | Server Behavior | Frontend Client (`SimulationContext.tsx`) |
| :--- | :--- | :--- |
| **Monotonic `serverSeq`** | `SessionManager.nextServerSeq` increments per session across `BELIEF_TICK`, `SESSION_META`, and `ACK` frames. | `wsLastServerSeqRef` resets to `0` per fresh WS connection (`onopen`) and skips stale out-of-order `BELIEF_TICK` frames (`<= wsLastServerSeqRef`). |
| **Explicit Keepalive & State Sync** | Responds to `PING` with `PONG` (tick + `serverSeq`); responds to `REQUEST_SYNC` with immediate `sendStateToClient` role-filtered `BELIEF_TICK` + `ACK`. | Sends periodic `PING` every `20s`; emits `REQUEST_SYNC` upon `AUTH_SUCCESS` whenever `reconnectRecovered` or `activeSessionId` is present; uses jittered exponential backoff (`1s → 10s + 0..300ms` jitter). |
| **Idempotent Commands (`clientEventId`)** | Both HTTP (`/api/decisions/:id`, `/api/messages/:id/send`) and WS (`SUBMIT_DECISION`, `SEND_MESSAGE`) check SQLite `idempotency_records` by `(session_id, endpoint, idempotency_key)` and return `{ ...cached, deduplicated: true }`, incrementing `wsMonitor.duplicateEventsPrevented`. | Generates unique `clientEventId` (`crypto.randomUUID()` fallback) sent in JSON body and `X-Idempotency-Key` header on `sendMessage` and `submitDecision`. |

---

## 4. Per-Socket & API Rate Limiting (`auth/crypto.ts`)

| Limiter | Default Budget | Window |
| :--- | :---: | :---: |
| `wsMessageRateLimiter` | 120 inbound WS frames | 10 s / socket |
| `loginRateLimiter` | 5 failed/auth attempts | 60 s (`PS26248_RATE_LOGIN_MAX`) |
| `joinRateLimiter` | 15 join attempts | 60 s (`PS26248_RATE_JOIN_MAX`) |
| `roomCreateRateLimiter` | 30 room creations | 60 s (`PS26248_RATE_ROOM_MAX`) |
| `messageRateLimiter` | 180 transmissions | 60 s (`PS26248_RATE_MSG_MAX`) |
| `decisionRateLimiter` | 180 orders | 60 s (`PS26248_RATE_DECISION_MAX`) |
| `replayRateLimiter` | 240 timeline seeks | 60 s (`PS26248_RATE_REPLAY_MAX`) |
| `exportRateLimiter` | 30 heavy AAR exports | 60 s (`PS26248_RATE_EXPORT_MAX`) |
| `adminActionRateLimiter` | 40 admin/backup actions | 60 s (`PS26248_RATE_ADMIN_MAX`) |
