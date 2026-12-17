# PS 26248: Network Resilience & Two-Network Separation Report

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Scope:** Strict architectural separation between **Simulated Tactical Communication Network** and **Actual Application Network**, plus reconnection, state sync, and pending action queue safety.

---

## 1. Strict Distinction Between the Two Networks

| Dimension | A. Simulated Tactical Communication Network | B. Actual Application Network (`LAN / WebSocket / HTTP`) |
| :--- | :--- | :--- |
| **Layer / Scope** | Inside-scenario RF/VHF, SATCOM, fiber links & EMCON rules across simulated tactical nodes | Real OS/Browser transport between participant workstation & Fastify server (`127.0.0.1:3001` / LAN IP) |
| **Implementation** | `packages/engine/src/{degradation,commgraph,engine}.ts`, `apps/sim-server/src/session_manager.ts` | `apps/web/src/context/SimulationContext.tsx`, `apps/web/src/utils/networkQueue.ts`, `apps/sim-server/src/ws.ts` |
| **Failure Mode** | Delay, Gilbert-Elliott burst dropout, garbling, phantom spoofing, `TTL_EXPIRED`, total PACE denial (`ALL_PACE_UNAVAILABLE`), `SILENT` EMCON blocks | Browser `offline` event, WebSocket drop (`4006`/`1006`), HTTP timeout / `503` / server restart |
| **User Indicator** | Comms Panel link health (`UP` / `DEGRADED` / `DOWN / JAMMED`), `EMCON` selector, PACE badges (`JAMMED` / `READY` / `STANDBY`) | Header indicator (`LIVE DATALINK` green / `RECONNECTING` amber / `DISCONNECTED` red / `SERVER UNAVAILABLE`), `QUEUE: N` pill, crimson recovery banner |
| **Cross-System Isolation** | Simulated jamming/blackout **never closes the live WebSocket** or logs out participants; simulation ticks continue advancing. | Real browser network outage transitions transport cleanly to local queueing **without mutating in-scenario tactical link states**. |

---

## 2. Application Network Resilience Mechanisms

1. **Real-Time Connection Monitoring (`SimulationContext.tsx`, `Header.tsx`):**
   - Tracks 4 explicit states (`AppConnectionStatus`): `CONNECTED`, `RECONNECTING`, `DISCONNECTED`, `SERVER_UNAVAILABLE`.
   - Subscribes to `window` `'online'` and `'offline'` events immediately without polling loops.
   - Measures real WS round-trip latency (`networkLatencyMs`) via 15s `PING` -> `PONG` echoing correlated `clientEventId`, and updates `lastSyncAt` on ticks/acks.
   - Displays non-intrusive retry attempt badge (`RECONNECTING`) and manual `SYNC QUEUED` / `RECONNECT NOW` controls cleanly in `App.tsx`.

2. **Safe Reconnection & Multiplayer Room Synchronization (`SimulationContext.tsx`, `ws.ts`, `routes/rooms.ts`):**
   - Exponential backoff (`1s` -> `2s` -> `4s` -> `8s` -> cap `10s`) with bounded random jitter (`0–449 ms`) and `MAX_RECONNECT_ATTEMPTS = 8` before elevating to `SERVER_UNAVAILABLE`.
   - Authenticates strictly on connection (`{ type: 'AUTH', token, roomId, sessionId, reconnect }`), rejecting forged roles, expired tokens (`4001`), or non-room joins (`4003`).
   - Re-syncs server state via `REQUEST_SYNC`, monotonic `serverSeq` sequence guard preventing out-of-order `BELIEF_TICK` regression, and full REST telemetry refresh (`decisions`, `messages`, `probes`).
   - Fixed multiplayer room presence bug (`FIN-DEF-02`): WS effect now keys on primitive `activeRoomId` instead of the mutable `activeRoom` object, and `rooms.ts` broadcasts `EXERCISE_STATUS` via `emitRoomEvent()` so trainees auto-enter running simulations without drops.

3. **Local Pending Action Queue & Expiration Guard (`apps/web/src/utils/networkQueue.ts`):**
   - Supported queueable mutations while offline: `DECISION`, `MESSAGE`, `DIAGNOSIS`, `PROBE_RESPONSE`.
   - Assigns client UUID (`clientEventId`) and local creation timestamp persisted to user-scoped `localStorage`.
   - Distinguishes statuses: `QUEUED_LOCAL`, `SUBMITTING`, `ACCEPTED`, `REJECTED` (server `4xx` validation/auth denial halts retry cleanly), `FAILED` (TTL exceeded).
   - **Expiration Safety Guard:** Actions older than `10` minutes (`600,000 ms`) automatically transition to `FAILED` (`Expired locally while offline`) rather than silently executing stale commands after long blackouts.
   - **UI Honesty & Toast Auto-Clear:** Displays amber `'Queued locally while offline'` toast while queued (`accept_02`) and automatically clears that warning toast upon server acceptance/sync (`accept_03`).
   - **Server-Side Idempotency (`idempotency_records`, 48h TTL):** Checked cleanly across `/api/decisions`, `/api/messages`, `/api/diagnoses`, `/api/probes/:id/respond`, and WS `clientEventId` handlers.

---

## 3. Verification Results

- **Unit & Integration Tests:**
  - `apps/web/tests/phase16_network_resilience_ui.test.tsx` (`3/3` PASS): Offline queue creation, 10-min TTL expiration guard (`EXPIRED` never replays), `4xx` `REJECTED` stopping infinite retries, and Header `DISCONNECTED`/`QUEUE: 1` rendering.
  - `apps/sim-server/tests/master_audit_verification.test.ts` (`3/3` PASS): Proves `ALL_PACE_UNAVAILABLE` returns honest `DROPPED` telemetry while WebSocket ticks continue running (`serverAccepted`), abrupt `ws.terminate()` reconnect + `REQUEST_SYNC`, `clientEventId` deduplication on retried decisions/messages/diagnoses/probes, and server restart recovery (`emcon_mode` & `nextServerSeq`).
- **Load & Fault Storm (`scripts/phase12-load-runner.mjs --users=5,10,25,50 --ticks=15 --reconnect-storm`):**
  - `5` users (`2/2` dropped synced), `10` users (`5/5` synced), `25` users (`12/12` synced), `50` users across `10` active rooms (`25/25` forced disconnects synced, `idempotencyDeduplicated: true`, `0` HTTP/WS errors).
- **Live Multi-Context Edge Browser Acceptance (`verify_master_acceptance_browser.mjs`):**
  - **`5/5` PASS** across `4` isolated incognito contexts: confirmed live tactical `EW_JAM` shifts RF channels to `DOWN / JAMMED` while keeping `LIVE DATALINK` online (`accept_01`), real browser `offline: true` queues order as `QUEUE: 1` (`accept_02`), restoring network auto-syncs order at `T+5 COMMITTED` without stale toast or duplicates (`accept_03`), and post-exercise assessment cites `[T+5] ENGAGE_HOSTILE` cleanly (`accept_04`).
