import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { EventStore } from '@ps26248/engine';
import { createApp } from '../src/app.js';
import {
  reopenDatabase,
  closeDatabase,
  db,
  getSchemaVersion,
  pruneOldIdempotencyRecords,
  withSqliteRetry,
} from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { adaptiveManager } from '../src/adaptive_manager.js';
import { authService } from '../src/auth/service.js';
import {
  hashPassword,
  loginRateLimiter,
  joinRateLimiter,
  roomCreateRateLimiter,
  messageRateLimiter,
  decisionRateLimiter,
  replayRateLimiter,
  exportRateLimiter,
  apiWriteRateLimiter,
} from '../src/auth/crypto.js';
import { wsMonitor } from '../src/ws.js';

const serverRequire = createRequire(import.meta.url);
const WebSocketClient = serverRequire('ws');

function clearAllRateLimiters() {
  loginRateLimiter.clearAll();
  joinRateLimiter.clearAll();
  roomCreateRateLimiter.clearAll();
  messageRateLimiter.clearAll();
  decisionRateLimiter.clearAll();
  replayRateLimiter.clearAll();
  exportRateLimiter.clearAll();
  apiWriteRateLimiter.clearAll();
}

describe('Phase 12: Multiplayer Stress, WebSocket Reliability, SQLite Concurrency, Recovery & Adaptive Scalability', () => {
  let tempRoot: string;
  let dbPath: string;
  let app: any;
  let baseUrl: string;
  let wsUrl: string;

  let adminToken: string;
  let directorToken: string;
  let traineeTokens: Array<{ id: string; username: string; token: string; role: string }> = [];

  beforeAll(async () => {
    clearAllRateLimiters();
    process.env.AI_ENABLED = 'false';
    process.env.LOG_LEVEL = 'error';
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ps26248-phase12-'));
    dbPath = path.join(tempRoot, 'phase12_ha.db');
    process.env.DATABASE_PATH = dbPath;
    process.env.BACKUP_DIR = path.join(tempRoot, 'backups');

    reopenDatabase(dbPath);
    sessionManager.init();
    adaptiveManager.registerSessionHooks();
    app = await createApp({ enableStatic: false });
    await app.listen({ port: 0, host: '127.0.0.1' });

    const addr = app.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3088;
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws/session`;

    // Provision 20 disposable load trainee accounts + authenticate concurrently via async scrypt
    const roles = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER', 'MARITIME_OFFICER', 'CYBER_EW_SPECIALIST'];
    const { hash, salt } = hashPassword('Phase12#Pass');
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT OR IGNORE INTO users (id, username, display_name, rank, default_role, system_role, password_hash, salt, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (let i = 0; i < 20; i++) {
      stmt.run(`p12-u-${i}`, `p12_user_${i}`, `Load Officer ${i}`, 'MAJOR', roles[i % roles.length], 'TRAINEE', hash, salt, now);
    }

    const adminAuth = await authService.authenticateUserAsync({ username: 'admin', password: 'dssc2026' });
    const dirAuth = await authService.authenticateUserAsync({ username: 'director', password: 'dssc2026' });
    adminToken = adminAuth!.token;
    directorToken = dirAuth!.token;

    const authPromises = Array.from({ length: 20 }, async (_, i) => {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: `p12_user_${i}`, password: 'Phase12#Pass' }),
      });
      expect(res.status).toBe(200);
      const data: any = await res.json();
      return { id: data.user.id, username: `p12_user_${i}`, token: data.token, role: roles[i % roles.length] };
    });
    traineeTokens = await Promise.all(authPromises);
  });

  afterAll(async () => {
    clearAllRateLimiters();
    sessionManager.stopAllTimers();
    await app.close();
    closeDatabase();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  });

  it('1. Enforces Schema v7+, tuned WAL SQLite concurrency pragmas, and exposes /readyz probe', async () => {
    expect(getSchemaVersion()).toBeGreaterThanOrEqual(7);

    const journal = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    const timeout = db.prepare('PRAGMA busy_timeout').get() as { timeout: number };
    const cache = db.prepare('PRAGMA cache_size').get() as { cache_size: number };
    const tableCheck = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='idempotency_records'").get() as { name: string } | undefined;

    expect(journal.journal_mode.toLowerCase()).toBe('wal');
    expect(timeout.timeout).toBe(8000);
    expect(cache.cache_size).toBe(-16000);
    expect(tableCheck?.name).toBe('idempotency_records');

    const readyRes = await app.inject({ method: 'GET', url: '/readyz' });
    expect(readyRes.statusCode).toBe(200);
    const readyJson = JSON.parse(readyRes.body);
    expect(readyJson.ready).toBe(true);
    expect(readyJson.schemaVersion).toBeGreaterThanOrEqual(7);
    expect(readyJson.databaseHealthy).toBe(true);
    expect(readyJson.capacity).toBeDefined();
    expect(readyJson.recovery).toBeDefined();
  });

  it('2. Bounds EventStore memory without losing cumulative sequence/digest integrity and maintains 20-client 4-room isolation', async () => {
    // 2a. Verify bounded EventStore ring buffer keeps <= 2000 events while preserving chain continuity
    const store = new EventStore(150);
    for (let i = 1; i <= 420; i++) {
      store.append({
        id: `evt-${i}`,
        tick: i,
        type: 'INJECT_TRIGGERED',
        visibility: 'ALL',
        payload: { seq: i },
        timestamp: 1000 + i,
      });
    }
    expect(store.count()).toBe(150);
    expect(store.totalAppendedCount()).toBe(420);
    expect(store.getLatestTick()).toBe(420);
    expect(store.getRecent(10).length).toBe(10);
    expect(store.getRecent(10)[9].id).toBe('evt-420');
    expect(store.computeHash()).toMatch(/^[a-f0-9]{64}$/);

    // 2b. Create 4 rooms, assign 20 trainees (5/room), connect 20 concurrent WS sockets, verify zero cross-room leaks
    const scRes = await app.inject({
      method: 'GET',
      url: '/api/scenarios',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const scenarioId = JSON.parse(scRes.body).scenarios[0].id;

    const rooms: any[] = [];
    for (let r = 0; r < 4; r++) {
      const rmRes = await app.inject({
        method: 'POST',
        url: '/api/rooms',
        headers: { authorization: `Bearer ${directorToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: `P12 Multi Room ${r}`, scenarioId, participantLimit: 10 }),
      });
      expect(rmRes.statusCode).toBe(200);
      rooms.push(JSON.parse(rmRes.body).room);
    }

    await Promise.all(
      traineeTokens.map(async (u, idx) => {
        const room = rooms[idx % 4];
        const jRes = await app.inject({
          method: 'POST',
          url: '/api/rooms/join',
          headers: { authorization: `Bearer ${u.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ joinCode: room.joinCode }),
        });
        expect(jRes.statusCode).toBe(200);
        const rRes = await app.inject({
          method: 'POST',
          url: `/api/rooms/${room.id}/ready`,
          headers: { authorization: `Bearer ${u.token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ isReady: true }),
        });
        expect(rRes.statusCode).toBe(200);
      })
    );

    const sessionIds: string[] = [];
    for (const room of rooms) {
      const sRes = await app.inject({
        method: 'POST',
        url: `/api/rooms/${room.id}/start`,
        headers: { authorization: `Bearer ${directorToken}` },
      });
      expect(sRes.statusCode).toBe(200);
      sessionIds.push(JSON.parse(sRes.body).sessionId);
    }

    const receivedByUser = new Map<number, string[]>();
    const sockets = await Promise.all(
      traineeTokens.map(
        (u, idx) =>
          new Promise<any>((resolve) => {
            const room = rooms[idx % 4];
            const sessId = sessionIds[idx % 4];
            const ws = new WebSocketClient(`${wsUrl}?roomId=${room.id}&sessionId=${sessId}`);
            receivedByUser.set(idx, []);
            ws.on('open', () => {
              ws.send(JSON.stringify({ type: 'AUTH', token: u.token, roomId: room.id, sessionId: sessId }));
            });
            ws.on('message', (raw: Buffer) => {
              const msg = JSON.parse(raw.toString());
              if (msg.type === 'BELIEF_TICK' && msg.sessionId) {
                receivedByUser.get(idx)!.push(msg.sessionId);
              }
              if (msg.type === 'AUTH_SUCCESS') {
                resolve({ ws, roomId: room.id, sessionId: sessId });
              }
            });
          })
      )
    );

    // Execute simultaneous steps + concurrent messages & decisions across all 4 sessions
    for (let t = 0; t < 12; t++) {
      for (const sId of sessionIds) {
        sessionManager.stepSession(sId);
      }
    }
    await new Promise((r) => setTimeout(r, 80));

    for (let idx = 0; idx < 20; idx++) {
      const expectedSess = sessionIds[idx % 4];
      const msgs = receivedByUser.get(idx) || [];
      expect(msgs.length).toBeGreaterThanOrEqual(5);
      expect(msgs.every((s) => s === expectedSess)).toBe(true);
    }

    // Complete & generate AAR for all 4 concurrent rooms
    await Promise.all(
      sessionIds.map(async (sId) => {
        const comp = await app.inject({
          method: 'POST',
          url: `/api/sessions/${sId}/complete`,
          headers: { authorization: `Bearer ${directorToken}` },
        });
        expect(comp.statusCode).toBe(200);
        const aar = await app.inject({
          method: 'GET',
          url: `/api/aar/${sId}`,
          headers: { authorization: `Bearer ${directorToken}` },
        });
        expect(aar.statusCode).toBe(200);
        expect(JSON.parse(aar.body).report).toBeDefined();
        expect(JSON.parse(aar.body).report.sessionId).toBe(sId);
      })
    );

    for (const s of sockets) {
      s.ws.close();
    }
    await new Promise((r) => setTimeout(r, 40));
  });

  it('3. Hardens WebSocket query-token rejection, reconnect stale-socket eviction (4009), PING/PONG & REQUEST_SYNC', async () => {
    // Query-string token must be refused immediately with 4001
    const rejectedCode = await new Promise<number>((resolve) => {
      const ws = new WebSocketClient(`${wsUrl}?token=${traineeTokens[0].token}`);
      ws.on('close', (code: number) => resolve(code));
    });
    expect(rejectedCode).toBe(4001);

    const scRes = await app.inject({
      method: 'GET',
      url: '/api/scenarios',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const scenarioId = JSON.parse(scRes.body).scenarios[0].id;
    const rmRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${directorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'P12 Reconnect Room', scenarioId, participantLimit: 6 }),
    });
    const room = JSON.parse(rmRes.body).room;
    await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${traineeTokens[0].token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ joinCode: room.joinCode }),
    });
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${room.id}/start`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const sessionId = JSON.parse(startRes.body).sessionId;

    // First connection opens & stays connected
    let ws1ClosedCode = 0;
    const ws1 = new WebSocketClient(`${wsUrl}?roomId=${room.id}&sessionId=${sessionId}`);
    await new Promise<void>((resolve) => {
      ws1.on('open', () => {
        ws1.send(JSON.stringify({ type: 'AUTH', token: traineeTokens[0].token, roomId: room.id, sessionId }));
      });
      ws1.on('close', (code: number) => {
        ws1ClosedCode = code;
      });
      ws1.on('message', (raw: Buffer) => {
        if (JSON.parse(raw.toString()).type === 'AUTH_SUCCESS') resolve();
      });
    });

    // Reconnect socket supersedes ws1 cleanly with close code 4009
    const ws2Frames: any[] = [];
    const ws2 = new WebSocketClient(`${wsUrl}?roomId=${room.id}&sessionId=${sessionId}`);
    await new Promise<void>((resolve) => {
      ws2.on('open', () => {
        ws2.send(JSON.stringify({
          type: 'AUTH',
          token: traineeTokens[0].token,
          roomId: room.id,
          sessionId,
          reconnect: true,
        }));
      });
      ws2.on('message', (raw: Buffer) => {
        const msg = JSON.parse(raw.toString());
        ws2Frames.push(msg);
        if (msg.type === 'AUTH_SUCCESS') {
          expect(msg.reconnectRecovered).toBe(true);
          ws2.send(JSON.stringify({ type: 'PING', clientEventId: 'ping-check-1' }));
          ws2.send(JSON.stringify({ type: 'REQUEST_SYNC', sessionId, clientEventId: 'sync-check-1' }));
        }
        if (
          ws2Frames.some((f) => f.type === 'PONG' && f.clientEventId === 'ping-check-1') &&
          ws2Frames.some((f) => f.type === 'ACK' && f.clientEventId === 'sync-check-1') &&
          ws2Frames.some((f) => f.type === 'BELIEF_TICK')
        ) {
          resolve();
        }
      });
    });

    await new Promise((r) => setTimeout(r, 40));
    expect(ws1ClosedCode).toBe(4009);
    expect(wsMonitor.getStats().reconnectCount).toBeGreaterThanOrEqual(1);
    ws2.close();
    await new Promise((r) => setTimeout(r, 30));
  });

  it('4. Prevents duplicate message and decision persistence under HTTP & WS network retries (clientEventId idempotency)', async () => {
    const scRes = await app.inject({
      method: 'GET',
      url: '/api/scenarios',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const scenarioId = JSON.parse(scRes.body).scenarios[0].id;
    const rmRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${directorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'P12 Idempotency Room', scenarioId, participantLimit: 6 }),
    });
    const room = JSON.parse(rmRes.body).room;
    await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${traineeTokens[1].token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ joinCode: room.joinCode }),
    });
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${room.id}/start`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const sessionId = JSON.parse(startRes.body).sessionId;

    // 4a. Duplicate HTTP Decision retries
    const decKey = 'http-dec-retry-001';
    const d1 = await app.inject({
      method: 'POST',
      url: `/api/decisions/${sessionId}`,
      headers: { authorization: `Bearer ${traineeTokens[1].token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        clientEventId: decKey,
        decisionType: 'REASSIGN_COMM_LINK',
        rationale: 'Shift to backup UHF corridor',
        confidence: 0.85,
        assessedInfoQuality: 0.8,
      }),
    });
    const d2 = await app.inject({
      method: 'POST',
      url: `/api/decisions/${sessionId}`,
      headers: {
        authorization: `Bearer ${traineeTokens[1].token}`,
        'content-type': 'application/json',
        'x-idempotency-key': decKey,
      },
      body: JSON.stringify({
        clientEventId: decKey,
        decisionType: 'REASSIGN_COMM_LINK',
        rationale: 'Shift to backup UHF corridor',
        confidence: 0.85,
        assessedInfoQuality: 0.8,
      }),
    });
    expect(d1.statusCode).toBe(200);
    expect(d2.statusCode).toBe(200);
    expect(JSON.parse(d2.body).deduplicated).toBe(true);
    expect(JSON.parse(d2.body).decision.id).toBe(JSON.parse(d1.body).decision.id);

    const decCount = db.prepare('SELECT COUNT(*) as c FROM decisions WHERE session_id = ?').get(sessionId) as { c: number };
    expect(decCount.c).toBe(1);

    // 4b. Duplicate HTTP Message retries
    const msgKey = 'http-msg-retry-001';
    const m1 = await app.inject({
      method: 'POST',
      url: `/api/messages/${sessionId}/send`,
      headers: { authorization: `Bearer ${traineeTokens[1].token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientEventId: msgKey, toRole: 'ALL', content: 'Check grid 45-12', paceTier: 'ALTERNATE' }),
    });
    const m2 = await app.inject({
      method: 'POST',
      url: `/api/messages/${sessionId}/send`,
      headers: { authorization: `Bearer ${traineeTokens[1].token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ clientEventId: msgKey, toRole: 'ALL', content: 'Check grid 45-12', paceTier: 'ALTERNATE' }),
    });
    expect(m1.statusCode).toBe(200);
    expect(m2.statusCode).toBe(200);
    expect(JSON.parse(m2.body).deduplicated).toBe(true);
    const msgCount = db.prepare('SELECT COUNT(*) as c FROM messages WHERE session_id = ?').get(sessionId) as { c: number };
    expect(msgCount.c).toBe(1);

    // 4c. Duplicate WS SUBMIT_DECISION & SEND_MESSAGE frames
    const ws = new WebSocketClient(`${wsUrl}?roomId=${room.id}&sessionId=${sessionId}`);
    const acks: any[] = [];
    await new Promise<void>((resolve) => {
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'AUTH', token: traineeTokens[1].token, roomId: room.id, sessionId }));
      });
      ws.on('message', (raw: Buffer) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'AUTH_SUCCESS') {
          ws.send(JSON.stringify({
            type: 'SUBMIT_DECISION',
            clientEventId: 'ws-dec-dup-1',
            decision: { decisionType: 'HOLD', rationale: 'Wait for recon confirmation', confidence: 0.6 },
          }));
          setTimeout(() => {
            ws.send(JSON.stringify({
              type: 'SUBMIT_DECISION',
              clientEventId: 'ws-dec-dup-1',
              decision: { decisionType: 'HOLD', rationale: 'Wait for recon confirmation', confidence: 0.6 },
            }));
          }, 25);
        }
        if (msg.type === 'ACK' && msg.clientEventId === 'ws-dec-dup-1') {
          acks.push(msg);
          if (acks.length === 2) resolve();
        }
      });
    });
    expect(acks[0].deduplicated).toBe(false);
    expect(acks[1].deduplicated).toBe(true);
    const decCountAfterWs = db.prepare('SELECT COUNT(*) as c FROM decisions WHERE session_id = ?').get(sessionId) as { c: number };
    expect(decCountAfterWs.c).toBe(2); // 1 from HTTP + 1 from WS (not 4!)
    ws.close();
  });

  it('5. Enforces route rate limiting (429) on join floods, room creation bursts & heavy AAR exports without impacting normal flow', async () => {
    clearAllRateLimiters();
    try {
      // Join flood: default max 15/min -> 16th invalid join returns 429
      let gotJoin429 = false;
      for (let i = 0; i < 18; i++) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/rooms/join',
          headers: { authorization: `Bearer ${traineeTokens[5].token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ joinCode: 'INVALID' }),
        });
        if (res.statusCode === 429) {
          gotJoin429 = true;
          break;
        }
      }
      expect(gotJoin429).toBe(true);

      // Export flood: default max 30/min -> 31st export returns 429
      const sessions = sessionManager.listSessions().filter((s) => s.status === 'COMPLETED');
      const targetSess = sessions[0]?.id;
      expect(targetSess).toBeTruthy();

      let gotExport429 = false;
      for (let i = 0; i < 33; i++) {
        const res = await app.inject({
          method: 'GET',
          url: `/api/aar/${targetSess}/csv`,
          headers: { authorization: `Bearer ${directorToken}` },
        });
        if (res.statusCode === 429) {
          gotExport429 = true;
          break;
        }
      }
      expect(gotExport429).toBe(true);
    } finally {
      clearAllRateLimiters();
    }
  });

  it('6. Survives SQLite concurrent read/write & online backup contention cleanly during active simulation', async () => {
    const scRes = await app.inject({
      method: 'GET',
      url: '/api/scenarios',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const scenarioId = JSON.parse(scRes.body).scenarios[0].id;
    const rmRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${directorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'P12 Contention Room', scenarioId, participantLimit: 6 }),
    });
    const room = JSON.parse(rmRes.body).room;
    await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${traineeTokens[2].token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ joinCode: room.joinCode }),
    });
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${room.id}/start`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const sessionId = JSON.parse(startRes.body).sessionId;

    // Interleave engine stepping + HTTP reads/writes + live SQLite VACUUM INTO backup simultaneously
    for (let i = 0; i < 8; i++) {
      sessionManager.stepSession(sessionId);
    }
    const [bakRes, msgRes, decRes, repRes] = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/api/admin/backups',
        headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ label: 'p12_concurrent_load' }),
      }),
      app.inject({
        method: 'POST',
        url: `/api/messages/${sessionId}/send`,
        headers: { authorization: `Bearer ${traineeTokens[2].token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ toRole: 'ALL', content: 'Concurrent write under backup', paceTier: 'PRIMARY' }),
      }),
      app.inject({
        method: 'POST',
        url: `/api/decisions/${sessionId}`,
        headers: { authorization: `Bearer ${traineeTokens[2].token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ decisionType: 'MOVE', rationale: 'Concurrent decision', confidence: 0.7 }),
      }),
      app.inject({
        method: 'GET',
        url: `/api/replay/${sessionId}/state?tick=4`,
        headers: { authorization: `Bearer ${traineeTokens[2].token}` },
      }),
    ]);

    expect(bakRes.statusCode).toBe(200);
    expect(JSON.parse(bakRes.body).backup.status).toBe('VERIFIED');
    expect(msgRes.statusCode).toBe(200);
    expect(decRes.statusCode).toBe(200);
    expect(repRes.statusCode).toBe(200);

    // Verify retry wrapper executes cleanly on transient SQLITE_BUSY simulation
    let attempts = 0;
    const retryResult = withSqliteRetry(() => {
      attempts++;
      if (attempts < 2) {
        const err: any = new Error('database is locked');
        err.code = 'SQLITE_BUSY';
        throw err;
      }
      return 'OK_AFTER_RETRY';
    }, 3);
    expect(retryResult).toBe('OK_AFTER_RETRY');
    expect(attempts).toBe(2);

    // Prune expired idempotency keys
    db.prepare(`
      INSERT OR REPLACE INTO idempotency_records (session_id, endpoint, idempotency_key, actor_user_id, response_json, created_at)
      VALUES (?, 'DECISION', 'old-key', ?, '{}', '2020-01-01T00:00:00.000Z')
    `).run(sessionId, traineeTokens[2].id);
    const pruned = pruneOldIdempotencyRecords(48);
    expect(pruned).toBeGreaterThanOrEqual(1);
  });

  it('7. Gracefully checkpoints active sessions on shutdown, recovers interrupted sessions on crash restart, keeps adaptive determinism, and reports live Admin capacity telemetry', async () => {
    const scRes = await app.inject({
      method: 'GET',
      url: '/api/scenarios',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const scenarioId = JSON.parse(scRes.body).scenarios[0].id;

    // Create 2 identical rooms & start running them
    const rm1 = JSON.parse((await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${directorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'P12 Recovery A', scenarioId, participantLimit: 4 }),
    })).body).room;
    const s1 = JSON.parse((await app.inject({
      method: 'POST',
      url: `/api/rooms/${rm1.id}/start`,
      headers: { authorization: `Bearer ${directorToken}` },
    })).body).sessionId;

    const rm2 = JSON.parse((await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${directorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'P12 Determinism B', scenarioId, participantLimit: 4 }),
    })).body).room;
    const s2 = JSON.parse((await app.inject({
      method: 'POST',
      url: `/api/rooms/${rm2.id}/start`,
      headers: { authorization: `Bearer ${directorToken}` },
    })).body).sessionId;

    // Enable adaptive engine deterministically on both rooms and step equally
    for (const sid of [s1, s2]) {
      await app.inject({
        method: 'PUT',
        url: `/api/adaptive/${sid}/config`,
        headers: { authorization: `Bearer ${directorToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: true, policyMode: 'CHALLENGE', baselineDifficulty: 'INTERMEDIATE' }),
      });
      for (let i = 0; i < 6; i++) sessionManager.stepSession(sid);
    }

    const evalRes1 = await app.inject({
      method: 'POST',
      url: `/api/adaptive/${s1}/evaluate`,
      headers: { authorization: `Bearer ${directorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ forceBypassCooldown: true }),
    });
    expect(evalRes1.statusCode).toBe(200);
    const eval1 = JSON.parse(evalRes1.body);

    const evalRes2 = await app.inject({
      method: 'POST',
      url: `/api/adaptive/${s2}/evaluate`,
      headers: { authorization: `Bearer ${directorToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ forceBypassCooldown: true }),
    });
    expect(evalRes2.statusCode).toBe(200);
    const eval2 = JSON.parse(evalRes2.body);
    expect(eval1.evaluated).toBe(eval2.evaluated);
    expect(eval1.metrics.tick).toBe(eval2.metrics.tick);
    expect(eval1.metrics.commReliability).toBe(eval2.metrics.commReliability);
    expect(eval1.struggleSignals).toEqual(eval2.struggleSignals);
    expect(eval1.competenceSignals).toEqual(eval2.competenceSignals);

    // Graceful shutdown flush pauses running sessions cleanly and persists snapshots
    sessionManager.startSession(s1);
    const flushRes = sessionManager.gracefulShutdownFlush();
    expect(flushRes.pausedSessions).toContain(s1);
    expect(flushRes.snapshotsSaved).toBeGreaterThanOrEqual(1);
    expect(sessionManager.getSession(s1)?.status).toBe('PAUSED');

    // Simulate ungraceful crash leaving s1 as RUNNING in SQLite, then restart DB + SessionManager
    db.prepare("UPDATE sessions SET status = 'RUNNING' WHERE id = ?").run(s1);
    closeDatabase();
    reopenDatabase(dbPath);
    sessionManager.init();
    adaptiveManager.registerSessionHooks();

    const recovery = sessionManager.getRecoverySummary();
    expect(recovery.interruptedSessionIds).toContain(s1);
    expect(recovery.restoredSessionsCount).toBeGreaterThanOrEqual(2);
    expect(sessionManager.getSession(s1)?.status).toBe('PAUSED');

    // Verify Admin Capacity Console endpoint exposes real telemetry and blocks trainees
    const forbiddenRes = await app.inject({
      method: 'GET',
      url: '/api/admin/overview',
      headers: { authorization: `Bearer ${traineeTokens[0].token}` },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    const adminRes = await app.inject({
      method: 'GET',
      url: '/api/admin/overview',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminRes.statusCode).toBe(200);
    const overview = JSON.parse(adminRes.body);
    expect(overview.server.cpuUsageMs).toBeDefined();
    expect(typeof overview.server.cpuUsageMs.user).toBe('number');
    expect(overview.server.runtimeMetrics).toBeDefined();
    expect(overview.server.wsStats.duplicateEventsPrevented).toBeGreaterThanOrEqual(1);
    expect(overview.recovery.interruptedSessionIds).toContain(s1);
  });
});
