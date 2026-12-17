import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import type { FastifyInstance } from 'fastify';
import { SimulationEngine, BUILT_IN_SCENARIOS, SCENARIO_PATROL_AMBUSH } from '@ps26248/engine';
import { initDatabase, db, closeDatabase } from '../src/db.js';
import { createApp } from '../src/app.js';
import { sessionManager } from '../src/session_manager.js';
import { backupManager } from '../src/backup_manager.js';
import { authService } from '../src/auth/service.js';

async function loginUser(baseUrl: string, username: string) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: process.env.DSSC_DEFAULT_USER_PASSWORD || 'dssc2026' }),
  });
  const data = (await res.json()) as any;
  if (!res.ok || !data?.token) {
    throw new Error(`Login failed for ${username}: ${res.status} ${JSON.stringify(data)}`);
  }
  return data;
}

function connectWsClient(
  wsBaseUrl: string,
  token: string,
  opts: { sessionId?: string; roomId?: string; reconnect?: boolean }
): Promise<{
  ws: WebSocket;
  authSuccess: any;
  messages: any[];
  waitForType: (type: string, timeoutMs?: number) => Promise<any>;
  sendCommand: (msg: any) => void;
}> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}/ws/session`);
    const messages: any[] = [];
    const timer = setTimeout(() => reject(new Error('WS handshake timeout')), 8000);

    ws.on('open', () => {
      ws.send(
        JSON.stringify({
          type: 'AUTH',
          token,
          sessionId: opts.sessionId || null,
          roomId: opts.roomId || null,
          reconnect: Boolean(opts.reconnect),
        })
      );
    });

    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString());
      messages.push(parsed);
      if (parsed.type === 'AUTH_SUCCESS') {
        clearTimeout(timer);
        resolve({
          ws,
          authSuccess: parsed,
          messages,
          sendCommand: (msg: any) => ws.send(JSON.stringify(msg)),
          waitForType: (targetType: string, timeoutMs = 5000) =>
            new Promise((resWait, rejWait) => {
              const existing = messages.find((m) => m.type === targetType);
              if (existing) return resWait(existing);
              const t = setTimeout(() => rejWait(new Error(`Timeout waiting for ${targetType}`)), timeoutMs);
              const onMsg = (buf: any) => {
                const p = JSON.parse(buf.toString());
                if (p.type === targetType) {
                  clearTimeout(t);
                  ws.off('message', onMsg);
                  resWait(p);
                }
              };
              ws.on('message', onMsg);
            }),
        });
      }
    });

    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe('Master Audit Verification: Two-Network Distinction, Tactical Degradation, Total PACE Denial, EMCON, Determinism & Restart Recovery', () => {
  let tmpDir: string;
  let app: FastifyInstance;
  let baseUrl: string;
  let wsBaseUrl: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps26248-master-audit-'));
    process.env.DATABASE_PATH = path.join(tmpDir, 'master_audit.db');
    process.env.BACKUP_DIR = path.join(tmpDir, 'backups');
    process.env.AI_ENABLED = 'false';

    initDatabase();
    sessionManager.init();
    app = await createApp({ enableStatic: false });
    const addr = await app.listen({ port: 0, host: '127.0.0.1' });
    const port = new URL(addr).port;
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    sessionManager.gracefulShutdownFlush();
    await app.close();
    closeDatabase();
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  });

  it('TEST-ENGINE-1: Verifies Deterministic Reproducibility (Dual Runs with Identical Seed & Inputs)', () => {
    const scenario = structuredClone(SCENARIO_PATROL_AMBUSH);
    const roles = ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'];

    const runOnce = () => {
      const eng = new SimulationEngine(scenario, roles, 'DETERMINISTIC-SEED-2026');
      eng.start('room-det');
      eng.triggerManualInject('EW_JAMMING', { jammingLevel: 0.65 }, 'room-det');
      for (let i = 0; i < 10; i++) {
        eng.tick('room-det');
      }
      eng.sendMessage(
        {
          messageId: '00000000-0000-4000-8000-000000000111',
          type: 'ORDER',
          sender: 'HQ_COMMANDER',
          recipient: 'LAND_COMMANDER',
          originTick: eng.getCurrentTick(),
          sourceReliability: 'B',
          informationCredibility: '2',
          content: {
            entityId: 'p1-red-1',
            position: { x: 24, y: 12 },
            identity: 'HOSTILE ARMOR',
            strength: 80,
          },
          status: 'IN_TRANSIT',
          degradationHistory: [],
          isSpoofed: false,
          isContradiction: false,
        },
        'HQ_COMMANDER',
        'LAND_COMMANDER',
        scenario.commLinks[0]!.id,
        'room-det'
      );
      for (let i = 0; i < 5; i++) eng.tick('room-det');
      return {
        tick: eng.getCurrentTick(),
        truth: eng.getGroundTruthEntities().map((e) => ({ id: e.id, x: e.position.x, y: e.position.y })),
        beliefs: eng.getPlayerBeliefs('LAND_COMMANDER').map((b) => ({
          id: b.entityIdGuess,
          pos: b.positionEstimate,
          conf: b.confidence,
        })),
        events: eng.getEventStore().getAll().map((e) => ({ tick: e.tick, type: e.type })),
      };
    };

    const runA = runOnce();
    const runB = runOnce();
    expect(runA).toEqual(runB);
  });

  it('TEST-ENGINE-2: Verifies Message Expiry, Corruption, Contradiction Preservation, Timed Inject Decay & EMCON Silence', () => {
    const scenario = structuredClone(SCENARIO_PATROL_AMBUSH);
    scenario.degradationProfile.delay = { type: 'fixed', fixedMs: 8000 }; // 8+ ticks delay
    scenario.degradationProfile.dropout = { type: 'random', lossRate: 0, burstLength: 1 };
    scenario.degradationProfile.corruption = {
      enabled: true,
      positionOffsetMax: 3,
      strengthErrorMax: 15,
      wrongIdProbability: 0,
      partialMessageProbability: 0,
    };

    const eng = new SimulationEngine(scenario, ['HQ_COMMANDER', 'LAND_COMMANDER'], 'TTL-TEST');
    eng.start('room-ttl');

    const linkId = scenario.commLinks[0]!.id;

    // 1. Message with tight expiry dies cleanly in queue before delivery
    const sentEvents = eng.sendMessage(
      {
        messageId: '00000000-0000-4000-8000-000000000222',
        type: 'CONTACT',
        sender: 'HQ_COMMANDER',
        recipient: 'LAND_COMMANDER',
        originTick: 0,
        expiresAtTick: 2,
        sourceReliability: 'A',
        informationCredibility: '1',
        content: { text: 'Perishable contact warning' },
        status: 'IN_TRANSIT',
        degradationHistory: [],
        isSpoofed: false,
        isContradiction: false,
      },
      'HQ_COMMANDER',
      'LAND_COMMANDER',
      linkId,
      'room-ttl'
    );
    expect(sentEvents.some((e) => e.type === 'MESSAGE_DELAYED')).toBe(true);

    eng.tick('room-ttl');
    const tick2 = eng.tick('room-ttl');
    expect(tick2.events.some((e) => e.type === 'MESSAGE_EXPIRED')).toBe(true);
    expect(tick2.deliveredMessages.length).toBe(0);

    // 2. Contradictory reports preserve conflict metadata instead of overwriting silently
    eng.triggerManualInject('CONTACT', { reportedPosition: { x: 10, y: 10 }, targetEntityId: 'hostile-x' }, 'room-ttl');
    eng.triggerManualInject('CONTRADICTION', { reportedPosition: { x: 35, y: 30 }, targetEntityId: 'hostile-x' }, 'room-ttl');
    const trackX = eng.getPlayerBeliefs('LAND_COMMANDER').find((b) => b.entityIdGuess === 'hostile-x');
    expect(trackX).toBeDefined();
    expect(trackX!.conflicts.length).toBeGreaterThanOrEqual(1);

    // 3. Timed Inject duration decays cleanly and restores commGraph links automatically
    eng.triggerManualInject('EW_JAMMING', { targetLink: linkId, jammingLevel: 0.9, durationTicks: 2 }, 'room-ttl');
    expect(eng.getCommGraph().getLinkStatus(linkId)).toBe('DOWN');
    eng.tick('room-ttl');
    const recoveryTick = eng.tick('room-ttl');
    expect(recoveryTick.events.some((e) => e.type === 'NET_RESTORED')).toBe(true);
    expect(eng.getCommGraph().getLinkStatus(linkId)).toBe('UP');

    // 4. EMCON SILENT prohibits non-emergency RF emissions and logs EMCON_VIOLATION
    eng.setEmconState('SILENT', 'room-ttl', 'LAND_COMMANDER');
    const emconEvts = eng.sendMessage(
      {
        messageId: '00000000-0000-4000-8000-000000000333',
        type: 'SITREP',
        sender: 'LAND_COMMANDER',
        recipient: 'HQ_COMMANDER',
        originTick: eng.getCurrentTick(),
        sourceReliability: 'A',
        informationCredibility: '1',
        content: { text: 'Breaking radio silence illegally' },
        status: 'IN_TRANSIT',
        degradationHistory: [],
        isSpoofed: false,
        isContradiction: false,
      },
      'LAND_COMMANDER',
      'HQ_COMMANDER',
      linkId,
      'room-ttl'
    );
    expect(emconEvts.some((e) => e.type === 'EMCON_VIOLATION')).toBe(true);
    expect(emconEvts.some((e) => e.type === 'MESSAGE_DROPPED')).toBe(true);
  });

  it('TEST-E2E-RESILIENCE: Total PACE Denial, Tactical Radio Failure vs WS Reconnect, Idempotency & Multi-Client Isolation', async () => {
    const dirAuth = await loginUser(baseUrl, 'director');
    const hqAuth = await loginUser(baseUrl, 'hq_cmd');
    const landAuth = await loginUser(baseUrl, 'land_cmd');
    const obsAuth = await loginUser(baseUrl, 'observer');

    // Create multiplayer room & join three roles
    const createRoomRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dirAuth.token}` },
      body: JSON.stringify({ name: 'Master Audit Room', scenarioId: BUILT_IN_SCENARIOS[0]!.id, participantLimit: 6 }),
    });
    const roomData = (await createRoomRes.json()) as any;
    const roomId = roomData.room.id;
    const joinCode = roomData.room.joinCode;

    for (const tok of [hqAuth.token, landAuth.token, obsAuth.token]) {
      const jr = await fetch(`${baseUrl}/api/rooms/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ joinCode }),
      });
      expect(jr.status).toBe(200);
    }

    const startRes = await fetch(`${baseUrl}/api/rooms/${roomId}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dirAuth.token}` },
    });
    const startJson = (await startRes.json()) as any;
    expect(startRes.status).toBe(200);
    const sessionId = startJson.sessionId;

    // Connect Director, Land, and Observer WebSockets simultaneously
    const dirWs = await connectWsClient(wsBaseUrl, dirAuth.token, { roomId, sessionId });
    const landWs = await connectWsClient(wsBaseUrl, landAuth.token, { roomId, sessionId });
    const obsWs = await connectWsClient(wsBaseUrl, obsAuth.token, { roomId, sessionId });

    // Confirm ground truth strictly isolated to Director
    const dirGt = await dirWs.waitForType('GROUND_TRUTH_TICK');
    const landBelief = await landWs.waitForType('BELIEF_TICK');
    const obsBelief = await obsWs.waitForType('BELIEF_TICK');
    expect(dirGt.groundTruth?.entities?.length).toBeGreaterThan(0);
    expect(landBelief.groundTruth).toBeUndefined();
    expect(obsBelief.groundTruth).toBeUndefined();

    // 1. Trigger ALL PACE CHANNELS FAILURE via Director API -> Total Tactical Denial
    const denialRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/inject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dirAuth.token}` },
      body: JSON.stringify({
        type: 'PACE_FAILURE',
        parameters: { paceTier: 'ALL' },
      }),
    });
    expect(denialRes.status).toBe(200);

    // Confirm application WebSocket & PING remain healthy while ALL tactical radio links are DOWN
    landWs.sendCommand({ type: 'PING', clientEventId: 'ping-during-total-jam' });
    const pong = await landWs.waitForType('PONG');
    expect(pong.clientEventId).toBe('ping-during-total-jam');

    // Attempt tactical transmission during ALL PACE UNAVAILABLE -> server accepts request & accurately reports DROPPED (NO false delivery!)
    const deniedTxRes = await fetch(`${baseUrl}/api/messages/${sessionId}/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${landAuth.token}`,
        'X-Idempotency-Key': 'msg-all-denied-1',
      },
      body: JSON.stringify({
        clientEventId: 'msg-all-denied-1',
        toRole: 'HQ_COMMANDER',
        paceTier: 'EMERGENCY',
        content: 'Distress call during total PACE outage',
      }),
    });
    const deniedTxJson = (await deniedTxRes.json()) as any;
    expect(deniedTxRes.status).toBe(200);
    expect(deniedTxJson.serverAccepted).toBe(true);
    expect(deniedTxJson.tacticalDelivered).toBe(false);
    expect(deniedTxJson.status).toBe('DROPPED');
    expect(deniedTxJson.dropReason).toBe('ALL_PACE_UNAVAILABLE');

    // Meanwhile trainee CAN still record tactical decisions during total comms denial
    const decKey = 'dec-during-denial-1';
    const decRes1 = await fetch(`${baseUrl}/api/decisions/${sessionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${landAuth.token}`,
        'X-Idempotency-Key': decKey,
      },
      body: JSON.stringify({
        clientEventId: decKey,
        decisionType: 'HOLD',
        rationale: 'Holding objective corridor under commanders intent despite total PACE outage.',
        confidence: 0.72,
        assessedInfoQuality: 0.45,
      }),
    });
    expect(decRes1.status).toBe(200);

    // 2. Restore ALTERNATE PACE channel, simulate abrupt Wi-Fi/LAN WebSocket disconnect + duplicate retry + recovery
    await fetch(`${baseUrl}/api/sessions/${sessionId}/inject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dirAuth.token}` },
      body: JSON.stringify({
        type: 'PACE_RESTORE',
        parameters: { paceTier: 'ALTERNATE' },
      }),
    });

    landWs.ws.terminate();
    await new Promise((r) => setTimeout(r, 80));

    // Reconnect Land participant using SAME auth token, verify role restored without duplication, and replay duplicate decision
    const landReconnectWs = await connectWsClient(wsBaseUrl, landAuth.token, {
      roomId,
      sessionId,
      reconnect: true,
    });
    expect(landReconnectWs.authSuccess.role).toBe('LAND_COMMANDER');
    expect(landReconnectWs.authSuccess.reconnectRecovered).toBe(true);

    // Send same decision ID upon reconnect -> deduplicated cleanly
    const decResRetry = await fetch(`${baseUrl}/api/decisions/${sessionId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${landAuth.token}`,
        'X-Idempotency-Key': decKey,
      },
      body: JSON.stringify({
        clientEventId: decKey,
        decisionType: 'HOLD',
        rationale: 'Duplicate retry post reconnect.',
        confidence: 0.72,
        assessedInfoQuality: 0.45,
      }),
    });
    const decRetryJson = (await decResRetry.json()) as any;
    expect(decRetryJson.deduplicated).toBe(true);

    const decRows = db
      .prepare('SELECT id FROM decisions WHERE session_id = ? AND role = ?')
      .all(sessionId, 'LAND_COMMANDER') as any[];
    expect(decRows.length).toBe(1);

    // Send Alternate PACE message & test ACK flow
    const altTxRes = await fetch(`${baseUrl}/api/messages/${sessionId}/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${landAuth.token}`,
        'X-Idempotency-Key': 'msg-alt-ok-1',
      },
      body: JSON.stringify({
        clientEventId: 'msg-alt-ok-1',
        toRole: 'HQ_COMMANDER',
        paceTier: 'ALTERNATE',
        content: 'Holding ridge on alternate bearer.',
      }),
    });
    const altTxJson = (await altTxRes.json()) as any;
    expect(altTxRes.status).toBe(200);
    expect(['DELIVERED', 'IN_TRANSIT', 'DROPPED']).toContain(altTxJson.status);

    // Step ticks & complete simulation, then simulate Server Restart + Backup/Restore verification
    sessionManager.stepSession(sessionId);
    sessionManager.stepSession(sessionId);

    const backup = await backupManager.createBackup('Master audit checkpoint');
    const verified = backupManager.verifyBackup(backup.filename);
    expect(verified.valid).toBe(true);

    // Simulate graceful shutdown & fresh process restart via sessionManager.init()
    const flushStats = sessionManager.gracefulShutdownFlush();
    expect(flushStats.snapshotsSaved).toBeGreaterThanOrEqual(1);
    sessionManager.init();

    const recoveredSession = sessionManager.getSession(sessionId);
    expect(recoveredSession).toBeDefined();
    expect(recoveredSession!.status).toBe('PAUSED');
    expect(recoveredSession!.engine.getCurrentTick()).toBeGreaterThanOrEqual(2);

    // Complete session & verify AAR reflects total comms denial & decisions without NaN/Infinity
    await fetch(`${baseUrl}/api/sessions/${sessionId}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${dirAuth.token}` },
    });
    const aarRes = await fetch(`${baseUrl}/api/aar/${sessionId}`, {
      headers: { Authorization: `Bearer ${dirAuth.token}` },
    });
    const aarJson = (await aarRes.json()) as any;
    expect(aarRes.status).toBe(200);
    expect(Number.isFinite(aarJson.report.scores.composite)).toBe(true);
    expect(aarJson.report.messageTelemetry.dropped).toBeGreaterThanOrEqual(1);

    // Confirm Observer cannot tamper with decisions or read private HQ radio traffic
    const obsDecRes = await fetch(`${baseUrl}/api/decisions/${sessionId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${obsAuth.token}` },
      body: JSON.stringify({ decisionType: 'ENGAGE', rationale: 'Unauthorized observer attempt' }),
    });
    expect(obsDecRes.status).toBe(403);

    const obsMsgsRes = await fetch(`${baseUrl}/api/messages/${sessionId}`, {
      headers: { Authorization: `Bearer ${obsAuth.token}` },
    });
    const obsMsgsJson = (await obsMsgsRes.json()) as any;
    expect(obsMsgsJson.messages).toEqual([]);

    // Verify JSON, CSV, and Print HTML (for PDF) exports + role-based observer containment
    const [jsonExp, csvExp, printExp, obsAarRes] = await Promise.all([
      fetch(`${baseUrl}/api/aar/${sessionId}/json`, { headers: { Authorization: `Bearer ${dirAuth.token}` } }),
      fetch(`${baseUrl}/api/aar/${sessionId}/csv`, { headers: { Authorization: `Bearer ${dirAuth.token}` } }),
      fetch(`${baseUrl}/api/aar/${sessionId}/print`, { headers: { Authorization: `Bearer ${dirAuth.token}` } }),
      fetch(`${baseUrl}/api/aar/${sessionId}`, { headers: { Authorization: `Bearer ${obsAuth.token}` } }),
    ]);
    expect(jsonExp.status).toBe(200);
    expect(csvExp.status).toBe(200);
    expect(printExp.status).toBe(200);
    expect(await csvExp.text()).toContain(sessionId);
    expect(await printExp.text()).toContain('@media print');
    const obsAarJson = (await obsAarRes.json()) as any;
    expect(obsAarJson.report.individualMetrics).toEqual([]);
    expect(obsAarJson.report.decisions).toEqual([]);

    // Verify EMCON HTTP endpoint posture update & message ACK validation
    const emconHttpRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/emcon`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landAuth.token}` },
      body: JSON.stringify({ emconState: 'SILENT' }),
    });
    expect(emconHttpRes.status).toBe(200);

    // Restore DB checkpoint backup after closing sockets and verify pre-completion decision history & schema integrity
    dirWs.ws.close();
    landReconnectWs.ws.close();
    obsWs.ws.close();

    const restoreSummary = await backupManager.restoreBackup(backup.filename, dirAuth.user.id, {
      confirmRestore: true,
    });
    expect(restoreSummary.restoredFrom).toBe(backup.filename);
    sessionManager.init();
    const postRestoreDecs = db
      .prepare('SELECT id FROM decisions WHERE session_id = ?')
      .all(sessionId) as any[];
    expect(postRestoreDecs.length).toBe(1);

    authService.logAudit(dirAuth.user.id, 'MASTER_AUDIT_VERIFIED', 'SYSTEM', 'PS26248', { sessionId });
  });
});
