# PS 26248: System Architecture & Technical Specification

**Project:** Immersive Multi-Domain Decision-Making Trainer for Degraded Communication Environments  
**Department:** Ministry of Defence / Defence Services Staff College (DSSC Wellington)  
**Classification:** SECRET // NOFORN (Simulated)  
**Date:** 2026-10-10

---

## 1. System Overview

PS 26248 is a full-stack tactical war-gaming simulation platform built for the Defence Services Staff College to train joint military commanders (Army, Navy, Air Force, Cyber/EW) in severely degraded, jammed, and contested communications environments.

```mermaid
graph TD
    Client[Vite React Tactical Client :5173] <-->|WebSocket & REST| Server[Fastify Simulation Server :3001]
    Server <--> Engine[Deterministic Simulation Engine]
    Server <--> DB[(Local SQLite Database - WAL Mode)]
    Engine <--> Comms[6-Stage Degradation Pipeline]
    Engine <--> Belief[Per-Player Belief State Manager]
    Server <--> RoomMgr[Multiplayer Room & Presence Manager]
    Server <--> ReplayMgr[Deterministic Historical Replay Manager]
```

---

## 2. Monorepo Structure

```
PS26248(2026)/
├── packages/
│   ├── schema/           # Shared Zod schemas, TypeScript types, and enums
│   ├── config/           # Simulation, network, and environmental configurations
│   └── engine/           # Pure TypeScript deterministic simulation engine
│       ├── src/engine.ts        # World state, entity ticks, snapshot hydration
│       ├── src/degradation.ts   # 6-stage comms degradation pipeline
│       ├── src/beliefstate.ts   # Per-role belief tracking & sensor error ellipses
│       ├── src/commgraph.ts     # Multi-tier PACE network topology
│       └── src/rng.ts           # Seeded Mulberry32 + Box-Muller PRNG
├── apps/
│   ├── sim-server/       # Fastify backend, SQLite persistence, WebSockets
│   │   ├── src/db.ts            # node:sqlite WAL database schema & migrations
│   │   ├── src/auth/            # Cryptographic tokens, scrypt, rate limiters, permissions
│   │   ├── src/room_manager.ts  # Persistent rooms, membership, presence
│   │   ├── src/session_manager.ts # Active session lifecycle & tick execution
│   │   ├── src/replay_manager.ts  # Deterministic replay state reconstruction
│   │   ├── src/ws.ts            # Authenticated WebSocket server & presence broadcasts
│   │   └── src/routes/          # REST endpoints (auth, rooms, sessions, replay, aar)
│   └── web/              # Vite React TypeScript frontend
│       ├── src/context/         # SimulationContext (WS datalink, auth, rooms, replay)
│       ├── src/components/
│       │   ├── Header.tsx           # Ticker, officer switcher, lobby entrance
│       │   ├── TacticalMap.tsx      # Canvas tactical radar & belief tracks
│       │   ├── CommsTerminal.tsx    # Multi-tier PACE radio terminal & message net
│       │   ├── DecisionConsole.tsx  # Orders console & rationale capture
│       │   ├── DiagnosisPanel.tsx   # Outage diagnosis & remediation
│       │   ├── RoomLobbyModal.tsx   # Multiplayer room management & roster
│       │   ├── ReplayTimelineBar.tsx # Historical timeline scrubber HUD
│       │   ├── ProbeModal.tsx       # SAGAT freeze probe modal
│       │   └── AARModal.tsx         # After-Action Review dossier & exports
```

---

## 3. Database Schema (`sim_trainer.db`)

1. **`users`**: Military officer profiles (ID, username, display name, rank, default role, password hash, salt, system role).
2. **`auth_tokens`**: 24-hour cryptographic session tokens with revocation status.
3. **`rooms`**: Persistent exercise rooms with human-readable join codes (`ALPHA-xxx`, `TIGER-xxx`), status (`LOBBY`, `RUNNING`, `PAUSED`, `COMPLETED`, `CLOSED`), and participant limits.
4. **`room_members`**: Member allocations per room with assigned operational roles and readiness states.
5. **`sessions`**: Active and completed simulation sessions (ticks, seed, scenario reference).
6. **`session_participants`**: Operational role mappings for simulation sessions.
7. **`sim_events`**: Immutable event store for all simulation events with session IDs and ticks.
8. **`session_snapshots`**: Serialized engine world snapshots taken every 25 ticks for rapid seeking.
9. **`messages`**: Tactical communications with PACE tier, in-transit latency, and delivered ticks.
10. **`decisions`**: Tactical command orders with military rationale, confidence, and assessed info quality.
11. **`diagnoses`**: Trainee outage hypotheses evaluated against ground truth.
12. **`probe_responses`**: SAGAT Level 1/2/3 situation awareness responses and objective scores.
13. **`aar_reports`**: After-Action Review composite scores, process/outcome ratings, and faculty directives.
14. **`audit_logs`**: Tamper-evident log of all privileged actions.
15. **`custom_scenarios`**: Instructor-authored scenario specifications with 11 operational sections.
16. **`scenario_versions`**: Immutable published scenario version snapshots for exercise anchoring and AAR fidelity.

---

## 4. Commands to Run & Test

```bash
# Install workspace dependencies
pnpm install

# Run all unit and integration tests (Engine + Server: 81 passing)
pnpm -r test

# Typecheck all packages (0 errors)
pnpm -r typecheck

# Production build
pnpm -r build

# Launch simulation server (localhost:3001)
pnpm --filter @ps26248/sim-server dev

# Launch Vite web client (localhost:5173)
pnpm --filter @ps26248/web dev
```
