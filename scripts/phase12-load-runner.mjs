import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverPkgPath = path.resolve(__dirname, '../apps/sim-server/package.json');
const serverRequire = createRequire(serverPkgPath);
const WebSocket = serverRequire('ws');

const { reopenDatabase, closeDatabase, db, getSchemaVersion } = await import('../apps/sim-server/dist/db.js');
const { createApp } = await import('../apps/sim-server/dist/app.js');
const { sessionManager } = await import('../apps/sim-server/dist/session_manager.js');
const {
  hashPassword,
  loginRateLimiter,
  joinRateLimiter,
  roomCreateRateLimiter,
  messageRateLimiter,
  decisionRateLimiter,
  replayRateLimiter,
  exportRateLimiter,
  apiWriteRateLimiter,
} = await import('../apps/sim-server/dist/auth/crypto.js');

const DEFAULT_PASS = 'LoadTest#2026';

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

function summarizeLatencies(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const avg = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
  return {
    count: sorted.length,
    avgMs: Math.round(avg * 100) / 100,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length ? Math.round(sorted[sorted.length - 1] * 100) / 100 : 0,
  };
}

async function runSingleProfile(userCount, ticksPerSession = 15) {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `ps26248-load-${userCount}-`));
  const dbPath = path.join(tempRoot, 'load_test.db');

  process.env.DATABASE_PATH = dbPath;
  process.env.BACKUP_DIR = path.join(tempRoot, 'backups');
  process.env.AI_ENABLED = 'false';
  process.env.LOG_LEVEL = 'error';
  loginRateLimiter.clearAll();
  joinRateLimiter.clearAll();
  roomCreateRateLimiter.clearAll();
  messageRateLimiter.clearAll();
  decisionRateLimiter.clearAll();
  replayRateLimiter.clearAll();
  exportRateLimiter.clearAll();
  apiWriteRateLimiter.clearAll();

  reopenDatabase(dbPath);
  sessionManager.init();
  const app = await createApp({ enableStatic: false });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 3099;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws/session`;

  const sqlitePragmas = {
    journalMode: db.prepare('PRAGMA journal_mode').get(),
    synchronous: db.prepare('PRAGMA synchronous').get(),
    busyTimeout: db.prepare('PRAGMA busy_timeout').get(),
    cacheSize: db.prepare('PRAGMA cache_size').get(),
    schemaVersion: getSchemaVersion(),
  };

  const roles = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER', 'MARITIME_OFFICER', 'CYBER_EW_SPECIALIST'];
  const roomCount = Math.max(1, Math.min(10, Math.ceil(userCount / 5)));

  // Seed strictly disposable load-test accounts
  const { hash, salt } = hashPassword(DEFAULT_PASS);
  const now = new Date().toISOString();
  const insUser = db.prepare(`
    INSERT INTO users (id, username, display_name, rank, default_role, system_role, password_hash, salt, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insUser.run('load-dir', 'load_dir', 'Load Director', 'COLONEL', 'WHITE_CELL_DIRECTOR', 'INSTRUCTOR', hash, salt, now);
  for (let i = 0; i < userCount; i++) {
    insUser.run(`load-u-${i}`, `load_user_${i}`, `Load Officer ${i}`, 'MAJOR', roles[i % roles.length], 'TRAINEE', hash, salt, now);
  }

  const startCpu = process.cpuUsage();
  const startWall = performance.now();

  const apiLatencies = [];
  let apiErrors = 0;

  async function timedFetch(urlPath, opts = {}) {
    const t0 = performance.now();
    try {
      const res = await fetch(`${baseUrl}${urlPath}`, opts);
      const dt = performance.now() - t0;
      apiLatencies.push(dt);
      const json = await res.json().catch(() => ({}));
      if (!res.ok) apiErrors++;
      return { ok: res.ok, status: res.status, json };
    } catch {
      apiLatencies.push(performance.now() - t0);
      apiErrors++;
      return { ok: false, status: 0, json: {} };
    }
  }

  // 1. Authenticate Director + N independent users concurrently
  const dirLogin = await timedFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'load_dir', password: DEFAULT_PASS }),
  });
  const dirToken = dirLogin.json.token;

  const userTokens = await Promise.all(
    Array.from({ length: userCount }, (_, i) =>
      timedFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: `load_user_${i}`, password: DEFAULT_PASS }),
      }).then((r) => ({ idx: i, token: r.json.token }))
    )
  );

  // 2. Create R rooms concurrently & join participants across rooms
  const scRes = await timedFetch('/api/scenarios', {
    headers: { Authorization: `Bearer ${dirToken}` },
  });
  const scenarioId = scRes.json.scenarios?.[0]?.id || '11111111-0001-0001-0001-000000000001';

  const rooms = await Promise.all(
    Array.from({ length: roomCount }, (_, rIdx) =>
      timedFetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dirToken}` },
        body: JSON.stringify({
          name: `Load Room ${rIdx + 1}`,
          scenarioId,
          participantLimit: 12,
        }),
      }).then((r) => r.json.room)
    )
  );

  const userRoomAssignments = await Promise.all(
    userTokens.map(async (u) => {
      const room = rooms[u.idx % roomCount];
      await timedFetch('/api/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u.token}` },
        body: JSON.stringify({ joinCode: room.joinCode }),
      });
      await timedFetch(`/api/rooms/${room.id}/ready`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u.token}` },
        body: JSON.stringify({ isReady: true }),
      });
      return { ...u, roomId: room.id };
    })
  );

  // 3. Start all rooms simultaneously
  const sessionIds = await Promise.all(
    rooms.map((rm) =>
      timedFetch(`/api/rooms/${rm.id}/start`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${dirToken}` },
      }).then((r) => r.json.sessionId)
    )
  );

  // 4. Open N independent authenticated WebSocket clients simultaneously
  let wsFramesReceived = 0;
  let wsErrors = 0;
  const sockets = await Promise.all(
    userRoomAssignments.map(
      (u) =>
        new Promise((resolve) => {
          const rmIdx = rooms.findIndex((r) => r.id === u.roomId);
          const sessId = sessionIds[rmIdx];
          const ws = new WebSocket(`${wsUrl}?roomId=${u.roomId}&sessionId=${sessId}`);
          const timer = setTimeout(() => resolve({ ws, authed: false }), 5000);
          ws.on('open', () => {
            ws.send(JSON.stringify({ type: 'AUTH', token: u.token, roomId: u.roomId, sessionId: sessId }));
          });
          ws.on('message', (buf) => {
            wsFramesReceived++;
            try {
              const msg = JSON.parse(buf.toString());
              if (msg.type === 'AUTH_SUCCESS') {
                clearTimeout(timer);
                resolve({ ws, authed: true, roomId: u.roomId, sessionId: sessId, token: u.token, idx: u.idx });
              }
            } catch {}
          });
          ws.on('error', () => {
            wsErrors++;
          });
        })
    )
  );

  // 5. Execute concurrent ticks, concurrent message bursts, concurrent decision bursts
  const tickWallStart = performance.now();
  for (let t = 0; t < ticksPerSession; t++) {
    for (const sId of sessionIds) {
      sessionManager.stepSession(sId);
    }
    if (t === 3 || t === 8) {
      await Promise.all(
        userRoomAssignments.map((u) => {
          const rmIdx = rooms.findIndex((r) => r.id === u.roomId);
          const sId = sessionIds[rmIdx];
          return Promise.all([
            timedFetch(`/api/messages/${sId}/send`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u.token}` },
              body: JSON.stringify({
                toRole: roles[(u.idx + 1) % roles.length],
                paceTier: t === 3 ? 'PRIMARY' : 'ALTERNATE',
                content: `Load ping user ${u.idx} tick ${t}`,
              }),
            }),
            timedFetch(`/api/decisions/${sId}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${u.token}` },
              body: JSON.stringify({
                decisionType: 'MOVE',
                rationale: `Load test maneuver rationale user ${u.idx} tick ${t}`,
                confidence: 0.72,
                assessedInfoQuality: 0.7,
              }),
            }),
          ]);
        })
      );
    }
  }
  const tickBurstMs = performance.now() - tickWallStart;

  // Optional reconnect storm + idempotency fault-injection verification
  let stormStats = null;
  if (reconnectStorm && sockets.length >= 2) {
    const half = Math.max(1, Math.floor(sockets.length / 2));
    const dropTargets = sockets.slice(0, half);
    for (const target of dropTargets) {
      try {
        target.ws.close(1006, 'Simulated packet drop');
      } catch {}
    }
    await new Promise((r) => setTimeout(r, 40));
    const reconnectResults = await Promise.all(
      dropTargets.map(
        (target) =>
          new Promise((resolve) => {
            const ws = new WebSocket(`${wsUrl}?roomId=${target.roomId}&sessionId=${target.sessionId}`);
            const timer = setTimeout(() => resolve({ ok: false }), 5000);
            ws.on('open', () => {
              ws.send(JSON.stringify({
                type: 'AUTH',
                token: target.token,
                roomId: target.roomId,
                sessionId: target.sessionId,
                reconnect: true,
              }));
            });
            ws.on('message', (buf) => {
              wsFramesReceived++;
              try {
                const msg = JSON.parse(buf.toString());
                if (msg.type === 'AUTH_SUCCESS' && msg.reconnectRecovered) {
                  ws.send(JSON.stringify({ type: 'REQUEST_SYNC', sessionId: target.sessionId }));
                } else if (msg.type === 'BELIEF_TICK') {
                  clearTimeout(timer);
                  target.ws = ws;
                  resolve({ ok: true });
                }
              } catch {}
            });
            ws.on('error', () => {
              wsErrors++;
            });
          })
      )
    );
    // Test duplicate HTTP submission suppression under load
    const sampleUser = userRoomAssignments[0];
    const sampleSess = sessionIds[0];
    const dupKey = `storm-dup-${Date.now()}`;
    const d1 = await timedFetch(`/api/decisions/${sampleSess}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sampleUser.token}` },
      body: JSON.stringify({
        clientEventId: dupKey,
        decisionType: 'MOVE',
        rationale: 'Storm duplicate check',
        confidence: 0.75,
        assessedInfoQuality: 0.7,
      }),
    });
    const d2 = await timedFetch(`/api/decisions/${sampleSess}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sampleUser.token}` },
      body: JSON.stringify({
        clientEventId: dupKey,
        decisionType: 'MOVE',
        rationale: 'Storm duplicate check',
        confidence: 0.75,
        assessedInfoQuality: 0.7,
      }),
    });
    stormStats = {
      droppedCount: dropTargets.length,
      reconnectedSyncedCount: reconnectResults.filter((r) => r.ok).length,
      idempotencyDeduplicated: Boolean(d1.ok && d2.ok && d2.json?.deduplicated === true),
    };
  }

  // 6. Concurrent Replay Seeks & Concurrent AAR Generation
  await Promise.all(
    userRoomAssignments.slice(0, Math.min(20, userCount)).map((u) => {
      const rmIdx = rooms.findIndex((r) => r.id === u.roomId);
      const sId = sessionIds[rmIdx];
      return timedFetch(`/api/replay/${sId}/state?tick=5`, {
        headers: { Authorization: `Bearer ${u.token}` },
      });
    })
  );

  await Promise.all(
    sessionIds.map((sId) =>
      timedFetch(`/api/sessions/${sId}/complete`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${dirToken}` },
      })
    )
  );

  await Promise.all(
    sessionIds.map((sId) =>
      timedFetch(`/api/aar/${sId}`, {
        headers: { Authorization: `Bearer ${dirToken}` },
      })
    )
  );

  // Measure direct SQLite read/write latency
  const sqlStart = performance.now();
  const totalPersistedEvents = db.prepare('SELECT COUNT(*) as cnt FROM sim_events').get().cnt;
  const sqlLatencyMs = Math.round((performance.now() - sqlStart) * 100) / 100;

  // Allow any final queued WS broadcasts briefly then close cleanly
  await new Promise((r) => setTimeout(r, 80));
  for (const s of sockets) {
    try {
      s.ws.close();
    } catch {}
  }

  const endCpu = process.cpuUsage(startCpu);
  const totalWallMs = performance.now() - startWall;
  const mem = process.memoryUsage();

  sessionManager.stopAllTimers();
  await app.close();
  closeDatabase();
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  } catch {}

  return {
    concurrentUsers: userCount,
    activeRooms: roomCount,
    ticksPerSession,
    totalWallMs: Math.round(totalWallMs),
    tickBurstMs: Math.round(tickBurstMs),
    sqlitePragmas,
    sqlCountQueryLatencyMs: sqlLatencyMs,
    totalPersistedEvents,
    eventsPerSec: Math.round((totalPersistedEvents / (totalWallMs / 1000)) * 10) / 10,
    wsConnected: sockets.filter((s) => s.authed).length,
    wsFramesReceived,
    wsThroughputPerSec: Math.round((wsFramesReceived / (totalWallMs / 1000)) * 10) / 10,
    wsErrors,
    apiErrors,
    ...(stormStats ? { reconnectStorm: stormStats } : {}),
    httpLatency: summarizeLatencies(apiLatencies),
    memoryMb: {
      rss: Math.round(mem.rss / (1024 * 1024)),
      heapUsed: Math.round(mem.heapUsed / (1024 * 1024)),
      heapTotal: Math.round(mem.heapTotal / (1024 * 1024)),
    },
    cpuMs: {
      user: Math.round(endCpu.user / 1000),
      system: Math.round(endCpu.system / 1000),
    },
  };
}

const args = process.argv.slice(2);
const usersArg = args.find((a) => a.startsWith('--users='));
const usersList = usersArg
  ? usersArg.replace('--users=', '').split(',').map((v) => parseInt(v, 10)).filter((n) => n > 0)
  : [5, 10, 25, 50];
const ticksArg = args.find((a) => a.startsWith('--ticks='));
const ticksCount = ticksArg ? parseInt(ticksArg.replace('--ticks=', ''), 10) : 15;
const reconnectStorm = args.includes('--reconnect-storm');

const cpus = os.cpus();
const environment = {
  measuredAt: new Date().toISOString(),
  hardware: {
    cpuModel: cpus[0]?.model || 'unknown',
    logicalCores: cpus.length,
    totalMemoryGb: Math.round((os.totalmem() / (1024 ** 3)) * 10) / 10,
  },
  os: {
    platform: os.platform(),
    release: os.release(),
    arch: os.arch(),
  },
  nodeVersion: process.version,
};

const results = [];
for (const uCount of usersList) {
  results.push(await runSingleProfile(uCount, ticksCount));
}

console.log(JSON.stringify({ environment, results }, null, 2));
