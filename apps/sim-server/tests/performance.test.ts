process.env['DATABASE_PATH'] = ':memory:';

import os from 'node:os';
import { performance } from 'node:perf_hooks';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { SimulationEngine, SCENARIO_PATROL_AMBUSH } from '@ps26248/engine';
import { createApp } from '../src/app.js';
import { initDatabase, closeDatabase, db } from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { replayManager } from '../src/replay_manager.js';
import { authService } from '../src/auth/service.js';
import { scenarioManager } from '../src/scenario_manager.js';
import { roomManager } from '../src/room_manager.js';
import { loginRateLimiter } from '../src/auth/crypto.js';

function createLargeBenchmarkScenario(gridSize = 100, unitCount = 50) {
  const base = structuredClone(SCENARIO_PATROL_AMBUSH);
  base.id = 'scn-perf-benchmark-large';
  base.name = 'LARGE SCALE BENCHMARK SCENARIO (100x100, 50 UNITS)';
  base.maxDurationTicks = 1200;

  const terrain: any[] = [];
  for (let y = 0; y < gridSize; y++) {
    for (let x = 0; x < gridSize; x++) {
      terrain.push({
        x,
        y,
        type: (x + y) % 11 === 0 ? 'URBAN' : (x * y) % 13 === 0 ? 'MOUNTAIN' : 'OPEN',
        elevationM: ((x + y) % 5) * 40,
        passable: true,
        movementCost: 1,
        concealmentBonus: 0.1,
      });
    }
  }
  base.map = {
    width: gridSize,
    height: gridSize,
    terrain,
    label: 'Large Benchmark Grid 100x100',
  };

  const roles = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER', 'MARITIME_OFFICER', 'CYBER_EW_SPECIALIST'] as const;
  const entities: any[] = [...base.entities];
  for (let i = entities.length; i < unitCount; i++) {
    const isBlue = i % 2 === 0;
    entities.push({
      id: `perf-ent-${i}`,
      displayName: `${isBlue ? 'Blue' : 'Red'} Formation ${i}`,
      type: isBlue ? (i % 3 === 0 ? 'INFANTRY' : 'ARMOR') : 'MECHANIZED',
      side: isBlue ? 'BLUE' : 'RED',
      position: { x: (i * 7) % gridSize, y: (i * 5) % gridSize },
      strength: 100,
      isAlive: true,
      concealment: 0.2,
      assignedPlayerId: isBlue ? roles[i % roles.length] : undefined,
      sensors: [
        {
          id: `perf-sen-${i}`,
          type: 'RADAR',
          rangeGridUnits: 12,
          accuracyPct: 0.85,
          affectedByJamming: true,
          affectedByEMCON: false,
        },
      ],
    });
  }
  base.entities = entities;
  return base;
}

describe('Phase 8: Performance, Scalability & Long-Run Stability Benchmarks', () => {
  let app: any;
  let directorToken: string;
  let directorUser: any;
  let hqUser: any;
  let landUser: any;
  let largeScenario: any;

  beforeAll(async () => {
    loginRateLimiter.clearAll();
    initDatabase();
    sessionManager.init();
    replayManager.clearCache();

    app = await createApp({ enableStatic: false });
    await app.listen({ port: 0, host: '127.0.0.1' });

    const dirAuth = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!;
    directorToken = dirAuth.token;
    directorUser = dirAuth.user;
    hqUser = authService.authenticateUser({ username: 'hq_cmd', password: 'dssc2026' })!.user;
    landUser = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.user;

    largeScenario = createLargeBenchmarkScenario(100, 50);
    const created = scenarioManager.createScenario(directorUser, largeScenario);
    largeScenario = created;
  });

  afterAll(async () => {
    sessionManager.stopAllTimers();
    if (app) await app.close();
    closeDatabase();
  });

  it('1. Measures engine tick throughput & snapshot generation on 100x100 / 50-unit large scenario over 1000 ticks', () => {
    const startLoad = performance.now();
    const engine = new SimulationEngine(largeScenario, ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER', 'MARITIME_OFFICER', 'CYBER_EW_SPECIALIST'], 'perf-seed-1000');
    engine.start('perf-ses-mem');
    const scenarioInitMs = performance.now() - startLoad;

    const startTicks = performance.now();
    for (let t = 0; t < 1000; t++) {
      engine.tick('perf-ses-mem');
    }
    const tickLoopMs = performance.now() - startTicks;
    const avgTickMs = tickLoopMs / 1000;

    const snapStart = performance.now();
    for (let s = 0; s < 20; s++) {
      const snap = engine.exportSerializableSnapshot();
      expect(snap.tick).toBe(1000);
    }
    const avgSnapshotMs = (performance.now() - snapStart) / 20;

    const hw = { cpu: os.cpus()[0]?.model, cores: os.cpus().length, totalMemGb: Math.round(os.totalmem() / (1024 ** 3)) };
    console.log('[PERF_METRIC] Hardware:', JSON.stringify(hw));
    console.log(`[PERF_METRIC] LargeScenarioInit(100x100,50units)=${scenarioInitMs.toFixed(2)}ms | 1000TicksTotal=${tickLoopMs.toFixed(2)}ms | AvgTick=${avgTickMs.toFixed(3)}ms | AvgSnapshotExport=${avgSnapshotMs.toFixed(2)}ms`);

    expect(scenarioInitMs).toBeLessThan(1500);
    expect(avgTickMs).toBeLessThan(15);
    expect(avgSnapshotMs).toBeLessThan(150);
  });

  it('2. Benchmarks SQLite event persistence, 100x replay seeks, repeated AAR generation & exports on 500-tick session', async () => {
    const ses = sessionManager.createSession({
      name: 'PERF 500-TICK PERSISTENT SESSION',
      scenarioId: largeScenario.id,
      seed: 777,
      tickRateMs: 1000,
      createdBy: directorUser.displayName,
    });

    // Inject decisions, diagnoses, probes & 500 ticks of persisted history
    const tRunStart = performance.now();
    for (let t = 0; t < 500; t++) {
      sessionManager.stepSession(ses.id);
    }
    const persistentRunMs = performance.now() - tRunStart;

    for (let d = 0; d < 25; d++) {
      db.prepare(`
        INSERT INTO decisions (id, session_id, user_id, role, tick, decision_type, target_id, parameters_json, rationale, confidence, information_quality, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `perf-dec-${d}`,
        ses.id,
        hqUser.id,
        'HQ_COMMANDER',
        (d + 1) * 18,
        'REDEPLOY',
        null,
        '{}',
        `Perf decision ${d}`,
        0.75,
        0.7,
        new Date().toISOString()
      );
    }

    const eventCountRow = db.prepare('SELECT COUNT(*) as c FROM sim_events WHERE session_id = ?').get(ses.id) as { c: number };
    const snapCountRow = db.prepare('SELECT COUNT(*) as c FROM session_snapshots WHERE session_id = ?').get(ses.id) as { c: number };

    // Benchmark 100 replay seeks (cold + cached seeks across timeline)
    replayManager.clearCache();
    const seekStart = performance.now();
    for (let i = 0; i < 100; i++) {
      const targetTick = (i * 17) % 495;
      const state = replayManager.seekToTick(ses.id, targetTick, {
        role: 'HQ_COMMANDER',
        callerRole: 'HQ_COMMANDER',
        isInstructor: false,
      });
      expect(state.tick).toBe(targetTick);
    }
    const seekTotalMs = performance.now() - seekStart;

    // Benchmark repeated AAR generation & exports (JSON / CSV / Print HTML)
    const aarStart = performance.now();
    for (let i = 0; i < 10; i++) {
      const aarRes = await app.inject({
        method: 'GET',
        url: `/api/aar/${ses.id}`,
        headers: { authorization: `Bearer ${directorToken}` },
      });
      expect(aarRes.statusCode).toBe(200);
      const { report } = JSON.parse(aarRes.body);
      expect(report.decisionTimeline.length).toBeGreaterThanOrEqual(25);
    }
    const aarAvgMs = (performance.now() - aarStart) / 10;

    const exportStart = performance.now();
    for (let i = 0; i < 5; i++) {
      const csvRes = await app.inject({
        method: 'GET',
        url: `/api/aar/${ses.id}/csv`,
        headers: { authorization: `Bearer ${directorToken}` },
      });
      expect(csvRes.statusCode).toBe(200);

      const printRes = await app.inject({
        method: 'GET',
        url: `/api/aar/${ses.id}/print`,
        headers: { authorization: `Bearer ${directorToken}` },
      });
      expect(printRes.statusCode).toBe(200);
    }
    const exportTotalMs = performance.now() - exportStart;

    // Benchmark simulated server restart session rehydration
    const restartStart = performance.now();
    sessionManager.stopAllTimers();
    sessionManager.init();
    const restartMs = performance.now() - restartStart;
    expect(sessionManager.getSession(ses.id)?.engine.getCurrentTick()).toBe(500);

    console.log(
      `[PERF_METRIC] 500TicksPersisted=${persistentRunMs.toFixed(2)}ms (events=${eventCountRow.c}, snapshots=${snapCountRow.c}) | 100ReplaySeeks=${seekTotalMs.toFixed(2)}ms | AvgAARGen=${aarAvgMs.toFixed(2)}ms | 10Exports(CSV+HTML)=${exportTotalMs.toFixed(2)}ms | ServerRestartRehydrate=${restartMs.toFixed(2)}ms`
    );

    expect(seekTotalMs).toBeLessThan(10000);
    expect(aarAvgMs).toBeLessThan(500);
    expect(restartMs).toBeLessThan(1500);
  });

  it('3. Handles multiple concurrent authenticated WebSocket participants without leaks or drops', async () => {
    const room = roomManager.createRoom(directorUser, 'PERF MULTIPLAYER ROOM', '11111111-0001-0001-0001-000000000001', 8);
    roomManager.joinRoomByCode(room.joinCode, hqUser);
    roomManager.joinRoomByCode(room.joinCode, landUser);

    const airAuth = authService.authenticateUser({ username: 'air_ctrl', password: 'dssc2026' })!;
    const marAuth = authService.authenticateUser({ username: 'maritime_cmd', password: 'dssc2026' })!;
    const cybAuth = authService.authenticateUser({ username: 'cyber_ew', password: 'dssc2026' })!;

    roomManager.joinRoomByCode(room.joinCode, airAuth.user);
    roomManager.joinRoomByCode(room.joinCode, marAuth.user);
    roomManager.joinRoomByCode(room.joinCode, cybAuth.user);

    const started = roomManager.startRoomExercise(room.id, directorUser);
    sessionManager.pauseSession(started.sessionId);

    const addrInfo = app.server.address();
    const port = typeof addrInfo === 'object' && addrInfo ? addrInfo.port : 0;
    const wsUrl = `ws://127.0.0.1:${port}/ws/session`;

    const tokens = [
      directorToken,
      authService.authenticateUser({ username: 'hq_cmd', password: 'dssc2026' })!.token,
      authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.token,
      airAuth.token,
      marAuth.token,
      cybAuth.token,
    ];

    const startWs = performance.now();
    const sockets = await Promise.all(
      tokens.map(
        (tok) =>
          new Promise<WebSocket>((resolve, reject) => {
            const ws = new WebSocket(wsUrl);
            ws.on('open', () => {
              ws.send(JSON.stringify({ type: 'AUTH', token: tok, roomId: room.id, sessionId: started.sessionId }));
            });
            ws.on('message', (raw) => {
              const msg = JSON.parse(raw.toString());
              if (msg.type === 'AUTH_SUCCESS') resolve(ws);
            });
            ws.on('error', reject);
          })
      )
    );

    const tickReceivedCounts = new Array(sockets.length).fill(0);
    sockets.forEach((ws, idx) => {
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'BELIEF_TICK' || msg.type === 'GROUND_TRUTH_TICK') {
          tickReceivedCounts[idx]++;
        }
      });
    });

    for (let t = 0; t < 15; t++) {
      sessionManager.stepSession(started.sessionId);
    }

    await new Promise((r) => setTimeout(r, 150));
    const wsElapsedMs = performance.now() - startWs;

    for (const count of tickReceivedCounts) {
      expect(count).toBeGreaterThanOrEqual(15);
    }

    for (const ws of sockets) {
      ws.close();
    }
    await new Promise((r) => setTimeout(r, 50));

    console.log(`[PERF_METRIC] ConcurrentWS(6clients,15ticks)=${wsElapsedMs.toFixed(2)}ms | heapUsedMb=${Math.round(process.memoryUsage().heapUsed / (1024 * 1024))}`);
  });
});
