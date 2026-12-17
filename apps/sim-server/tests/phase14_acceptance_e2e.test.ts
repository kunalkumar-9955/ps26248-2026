import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/app.js';
import {
  reopenDatabase,
  closeDatabase,
  db,
  getSchemaVersion,
  checkDatabaseIntegrity,
} from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { adaptiveManager } from '../src/adaptive_manager.js';
import { auditService } from '../src/audit_service.js';
import { backupManager } from '../src/backup_manager.js';
import { authService } from '../src/auth/service.js';
import {
  loginRateLimiter,
  joinRateLimiter,
  roomCreateRateLimiter,
  messageRateLimiter,
  decisionRateLimiter,
  replayRateLimiter,
  exportRateLimiter,
  apiWriteRateLimiter,
} from '../src/auth/crypto.js';
import { logger } from '../src/logger.js';

const require = createRequire(import.meta.url);
const WebSocketClient = require('ws');

function clearLimiters() {
  loginRateLimiter.clearAll();
  joinRateLimiter.clearAll();
  roomCreateRateLimiter.clearAll();
  messageRateLimiter.clearAll();
  decisionRateLimiter.clearAll();
  replayRateLimiter.clearAll();
  exportRateLimiter.clearAll();
  apiWriteRateLimiter.clearAll();
}

describe('Phase 14: Complete 10-Step End-to-End Acceptance Workflow & Security Regression Suite', () => {
  let tempRoot: string;
  let dbPath: string;
  let backupDir: string;
  let app: any;
  let baseUrl: string;
  let wsUrl: string;

  let adminToken: string;
  let instToken: string;
  let hqToken: string;
  let landToken: string;
  let airToken: string;
  let outsiderToken: string;

  let curriculumId: string;
  let scenarioId: string;
  let roomId: string;
  let sessionId: string;

  beforeAll(async () => {
    clearLimiters();
    process.env.AI_ENABLED = 'false';
    process.env.LOG_LEVEL = 'error';
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ps26248-phase14-'));
    dbPath = path.join(tempRoot, 'phase14_acceptance.db');
    backupDir = path.join(tempRoot, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });

    process.env.DATABASE_PATH = dbPath;
    process.env.BACKUP_DIR = backupDir;
    backupManager.setBackupDir(backupDir);

    reopenDatabase(dbPath);
    sessionManager.init();
    adaptiveManager.registerSessionHooks();
    app = await createApp({ enableStatic: false });
    await app.listen({ port: 0, host: '127.0.0.1' });

    const addr = app.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 3092;
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws/session`;

    adminToken = (await authService.authenticateUserAsync({ username: 'admin', password: 'dssc2026' }))!.token;
    outsiderToken = (await authService.authenticateUserAsync({ username: 'maritime_cmd', password: 'dssc2026' }))!.token;
  });

  afterAll(async () => {
    clearLimiters();
    sessionManager.stopAllTimers();
    backupManager.setBackupDir(null);
    if (app) await app.close();
    closeDatabase();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  });

  it('1. Executes complete 10-step Acceptance Exercise Workflow across independent clients, network recovery, replay, exports & isolated backup restore', async () => {
    // ── STEP 1: Administrator Setup ──────────────────────────────────────────
    expect(getSchemaVersion()).toBe(8);
    expect(checkDatabaseIntegrity().ok).toBe(true);

    const createAccount = async (payload: any) => {
      const r = await fetch(`${baseUrl}/api/admin/users`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify(payload),
      });
      expect(r.status).toBe(200);
      return r.json();
    };

    await createAccount({ username: 'p14_inst', displayName: 'Col. P14 Director', rank: 'Col', systemRole: 'INSTRUCTOR', defaultRole: 'WHITE_CELL_DIRECTOR', password: 'P14#Pass2026' });
    await createAccount({ username: 'p14_hq', displayName: 'Brig. P14 HQ', rank: 'Brig', systemRole: 'TRAINEE', defaultRole: 'HQ_COMMANDER', password: 'P14#Pass2026' });
    await createAccount({ username: 'p14_land', displayName: 'Col. P14 Land', rank: 'Col', systemRole: 'TRAINEE', defaultRole: 'LAND_COMMANDER', password: 'P14#Pass2026' });
    await createAccount({ username: 'p14_air', displayName: 'Wg Cdr. P14 Air', rank: 'WgCdr', systemRole: 'TRAINEE', defaultRole: 'AIR_CONTROLLER', password: 'P14#Pass2026' });

    const loginUser = async (username: string) => {
      const r = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'P14#Pass2026' }),
      });
      expect(r.status).toBe(200);
      return ((await r.json()) as any).token;
    };
    instToken = await loginUser('p14_inst');
    hqToken = await loginUser('p14_hq');
    landToken = await loginUser('p14_land');
    airToken = await loginUser('p14_air');

    // ── STEP 2: Curriculum Creation & Immutable Publishing ───────────────────
    const packsRes = await fetch(`${baseUrl}/api/training/exercises?packsOnly=true`, {
      headers: { Authorization: `Bearer ${instToken}` },
    });
    const packs = ((await packsRes.json()) as any).exercises;
    expect(packs.length).toBeGreaterThanOrEqual(2);

    const currCreateRes = await fetch(`${baseUrl}/api/training/curriculums`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instToken}` },
      body: JSON.stringify({
        title: 'Phase 14 Joint Acceptance Curriculum',
        description: 'End-to-end validation course under contested spectrum operations',
        domain: 'DEGRADED_COMMUNICATION',
        difficultyPreset: 'CONTESTED',
        expectedDurationMinutes: 60,
        intendedRoles: ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
        prerequisites: ['Joint C2 Fundamentals'],
        preExerciseInstructions: 'Follow PACE plan when primary VHF trunk degrades.',
        postAssessmentQuestions: ['Evaluate primary link failover timing'],
        exercises: [
          { orderIndex: 0, exerciseId: packs[0].id, scenarioId: packs[0].scenarioId, requiredPassPct: 65 },
          { orderIndex: 1, exerciseId: packs[1].id, scenarioId: packs[1].scenarioId, requiredPassPct: 70 },
        ],
      }),
    });
    expect(currCreateRes.status).toBe(200);
    curriculumId = ((await currCreateRes.json()) as any).curriculum.id;

    const pubCurrRes = await fetch(`${baseUrl}/api/training/curriculums/${curriculumId}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instToken}` },
      body: JSON.stringify({ changeNotes: 'Final Acceptance Baseline v1' }),
    });
    expect(pubCurrRes.status).toBe(200);

    // Published snapshot must remain immutable
    const mutatePubRes = await fetch(`${baseUrl}/api/training/curriculums/${curriculumId}/versions/1`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instToken}` },
      body: JSON.stringify({ title: 'Mutated Snapshot' }),
    });
    expect(mutatePubRes.status).toBe(403);

    // ── STEP 3: Scenario Creation, Validation & Publishing ───────────────────
    const scenCreateRes = await fetch(`${baseUrl}/api/scenarios`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instToken}` },
      body: JSON.stringify({
        name: 'Fictional Operation Amber Corridor',
        description: 'Synthetic multi-domain training scenario with EW jamming and cyber spoofing',
        difficultyPreset: 'CONTESTED',
        commandersIntent: 'Preserve C2 corridor while diagnosing spoofed track injects.',
        maxDurationTicks: 180,
        map: {
          width: 20,
          height: 20,
          label: 'Synthetic Western Sector',
        },
        entities: [
          {
            id: 'hq-blue',
            type: 'HQ',
            side: 'BLUE',
            displayName: 'TRIDENT-HQ',
            position: { x: 2, y: 2 },
            strength: 100,
            isAlive: true,
            concealment: 0.2,
            commNodeId: 'node-hq',
            sensors: [{ id: 's-hq', type: 'RADAR', rangeGridUnits: 15, accuracyPct: 0.9, affectedByJamming: true, affectedByEMCON: true }],
          },
          {
            id: 'land-blue',
            type: 'PLATOON',
            side: 'BLUE',
            displayName: 'BRAVO-CORPS',
            position: { x: 4, y: 4 },
            strength: 100,
            isAlive: true,
            concealment: 0.3,
            commNodeId: 'node-land',
            sensors: [{ id: 's-land', type: 'VISUAL', rangeGridUnits: 12, accuracyPct: 0.85, affectedByJamming: false, affectedByEMCON: false }],
          },
          {
            id: 'air-blue',
            type: 'CAS_ASSET',
            side: 'BLUE',
            displayName: 'EAGLE-CAP',
            position: { x: 6, y: 4 },
            strength: 100,
            isAlive: true,
            concealment: 0.1,
            commNodeId: 'node-air',
            sensors: [{ id: 's-air', type: 'RADAR', rangeGridUnits: 18, accuracyPct: 0.9, affectedByJamming: true, affectedByEMCON: true }],
          },
          {
            id: 'red-ew',
            type: 'EW_ASSET',
            side: 'RED',
            displayName: 'VIPER-JAM',
            position: { x: 14, y: 14 },
            strength: 90,
            isAlive: true,
            concealment: 0.3,
            sensors: [],
          },
        ],
        commNodes: [
          { id: 'node-hq', type: 'HQ', entityId: 'hq-blue', position: { x: 2, y: 2 }, activePace: 'PRIMARY', emcon: 'ACTIVE', availablePace: ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'] },
          { id: 'node-land', type: 'LAND_CMD', entityId: 'land-blue', position: { x: 4, y: 4 }, activePace: 'PRIMARY', emcon: 'ACTIVE', availablePace: ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'] },
          { id: 'node-air', type: 'AIR_CMD', entityId: 'air-blue', position: { x: 6, y: 4 }, activePace: 'PRIMARY', emcon: 'ACTIVE', availablePace: ['PRIMARY', 'ALTERNATE'] },
        ],
        commLinks: [
          {
            id: 'lnk-hq-land',
            fromNodeId: 'node-hq',
            toNodeId: 'node-land',
            paceTier: 'PRIMARY',
            bandwidthKbps: 128,
            latencyMs: 80,
            reliability: 0.85,
            jammingLevel: 0.35,
            cyberCompromised: false,
            terrainMasking: 0.1,
            status: 'UP',
            degradation: {
              delay: { minMs: 40, maxMs: 120, distribution: 'NORMAL' },
              dropout: { probability: 0.05, burstProbability: 0.02, burstDurationTicks: 1 },
              corruption: { probability: 0.02, positionOffsetMax: 1, strengthErrorMax: 5 },
              spoofing: { enabled: false, phantomProbability: 0, falseIdentityProbability: 0, fakePositionProbability: 0 },
              gpsDenialEnabled: false,
              gpsDriftRatePerTick: 0,
              contradictionRate: 0,
              jammingLevel: 0.35,
              cyberCompromised: false,
            },
          },
          {
            id: 'lnk-hq-land-alt',
            fromNodeId: 'node-hq',
            toNodeId: 'node-land',
            paceTier: 'ALTERNATE',
            bandwidthKbps: 32,
            latencyMs: 250,
            reliability: 0.95,
            jammingLevel: 0.05,
            cyberCompromised: false,
            terrainMasking: 0.05,
            status: 'UP',
            degradation: {
              delay: { minMs: 150, maxMs: 300, distribution: 'NORMAL' },
              dropout: { probability: 0.02, burstProbability: 0, burstDurationTicks: 1 },
              corruption: { probability: 0.01, positionOffsetMax: 0, strengthErrorMax: 2 },
              spoofing: { enabled: false, phantomProbability: 0, falseIdentityProbability: 0, fakePositionProbability: 0 },
              gpsDenialEnabled: false,
              gpsDriftRatePerTick: 0,
              contradictionRate: 0,
              jammingLevel: 0.05,
              cyberCompromised: false,
            },
          },
          {
            id: 'lnk-hq-air',
            fromNodeId: 'node-hq',
            toNodeId: 'node-air',
            paceTier: 'PRIMARY',
            bandwidthKbps: 256,
            latencyMs: 60,
            reliability: 0.9,
            jammingLevel: 0.1,
            cyberCompromised: false,
            terrainMasking: 0.05,
            status: 'UP',
            degradation: {
              delay: { minMs: 30, maxMs: 90, distribution: 'NORMAL' },
              dropout: { probability: 0.03, burstProbability: 0.01, burstDurationTicks: 1 },
              corruption: { probability: 0.01, positionOffsetMax: 0, strengthErrorMax: 2 },
              spoofing: { enabled: false, phantomProbability: 0, falseIdentityProbability: 0, fakePositionProbability: 0 },
              gpsDenialEnabled: false,
              gpsDriftRatePerTick: 0,
              contradictionRate: 0,
              jammingLevel: 0.1,
              cyberCompromised: false,
            },
          },
        ],
        injects: [
          { id: 'inj-jam-1', type: 'EW_JAMMING', triggerTick: 4, label: 'Jamming Burst', description: 'Synthetic EW jamming burst', parameters: { targetLink: 'lnk-hq-land', jammingLevel: 0.8 } },
        ],
        objectives: [
          { id: 'obj-1', label: 'Preserve C2', description: 'Maintain C2 coherence across PACE transition', position: { x: 4, y: 4 }, radiusGridUnits: 2, side: 'BLUE', completed: false, failed: false },
        ],
        probeSchedule: [
          {
            id: 'prb-acc-1',
            triggerTick: 5,
            pauseType: 'NONE',
            durationSeconds: 120,
            label: 'SA Check 1',
            questions: [
              {
                id: 'q-acc-1',
                text: 'Report active link status and hostile count.',
                type: 'COMMS',
                correctAnswerFromGroundTruth: true,
              },
            ],
          },
        ],
      }),
    });
    expect(scenCreateRes.status).toBe(200);
    scenarioId = ((await scenCreateRes.json()) as any).scenario.id;

    const pubScenRes = await fetch(`${baseUrl}/api/scenarios/${scenarioId}/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instToken}` },
      body: JSON.stringify({ changeNotes: 'Published for Acceptance Test' }),
    });
    expect(pubScenRes.status).toBe(200);

    // ── STEP 4: Multiplayer Room, Role Assignment & Isolation ────────────────
    const rmRes = await fetch(`${baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instToken}` },
      body: JSON.stringify({
        name: 'Phase 14 Acceptance Cohort',
        scenarioId,
        participantLimit: 6,
        curriculumId,
        curriculumVersion: 1,
      }),
    });
    expect(rmRes.status).toBe(200);
    const room = ((await rmRes.json()) as any).room;
    roomId = room.id;

    for (const tok of [hqToken, landToken, airToken]) {
      const jr = await fetch(`${baseUrl}/api/rooms/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ joinCode: room.joinCode }),
      });
      expect(jr.status).toBe(200);
      const rr = await fetch(`${baseUrl}/api/rooms/${roomId}/ready`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` },
        body: JSON.stringify({ isReady: true }),
      });
      expect(rr.status).toBe(200);
    }

    // Verify room isolation cleanly blocks non-member observer/outsider
    const outsiderRoomRes = await fetch(`${baseUrl}/api/rooms/${roomId}`, {
      headers: { Authorization: `Bearer ${outsiderToken}` },
    });
    expect(outsiderRoomRes.status).toBe(403);

    // ── STEP 5: Live Simulation, Independent Belief States & Adaptive Engine ─
    const startRes = await fetch(`${baseUrl}/api/rooms/${roomId}/start`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${instToken}` },
    });
    expect(startRes.status).toBe(200);
    sessionId = ((await startRes.json()) as any).sessionId;

    const connectWs = (token: string, reconnect = false) =>
      new Promise<{ ws: any; ticks: any[]; acks: any[] }>((resolve) => {
        const ws = new WebSocketClient(`${wsUrl}?roomId=${roomId}&sessionId=${sessionId}`);
        const ticks: any[] = [];
        const acks: any[] = [];
        ws.on('open', () => {
          ws.send(JSON.stringify({ type: 'AUTH', token, roomId, sessionId, reconnect }));
        });
        ws.on('message', (raw: Buffer) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === 'BELIEF_TICK') ticks.push(msg);
          if (msg.type === 'ACK') acks.push(msg);
          if (msg.type === 'AUTH_SUCCESS') {
            if (reconnect) ws.send(JSON.stringify({ type: 'REQUEST_SYNC', sessionId }));
            resolve({ ws, ticks, acks });
          }
        });
      });

    const clientHq = await connectWs(hqToken);
    let clientLand = await connectWs(landToken);
    const clientAir = await connectWs(airToken);

    // Configure adaptive engine + advance simulation past EW inject & probe tick
    const adaptCfgRes = await fetch(`${baseUrl}/api/adaptive/${sessionId}/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instToken}` },
      body: JSON.stringify({ enabled: true, policyMode: 'SUPPORTIVE', baselineDifficulty: 'ADVANCED' }),
    });
    expect(adaptCfgRes.status).toBe(200);

    for (let i = 0; i < 6; i++) sessionManager.stepSession(sessionId);
    await new Promise((r) => setTimeout(r, 80));

    // Trainees NEVER receive groundTruth on BELIEF_TICK and maintain role-scoped views
    expect(clientHq.ticks.length).toBeGreaterThanOrEqual(4);
    expect(clientHq.ticks.every((t) => t.groundTruth === undefined)).toBe(true);
    expect(clientHq.ticks.every((t) => t.role === 'HQ_COMMANDER')).toBe(true);
    expect(clientLand.ticks.every((t) => t.role === 'LAND_COMMANDER')).toBe(true);
    expect(clientAir.ticks.every((t) => t.role === 'AIR_CONTROLLER')).toBe(true);

    // Radio PACE message, idempotent Tactical Decision, Outage Diagnosis, and SAGAT Probe Response
    const msgRes = await fetch(`${baseUrl}/api/messages/${sessionId}/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landToken}` },
      body: JSON.stringify({ clientEventId: 'p14-msg-1', toRole: 'HQ_COMMANDER', paceTier: 'ALTERNATE', content: 'Jamming on primary VHF trunk; holding corridor.' }),
    });
    expect(msgRes.status).toBe(200);

    const decKey = 'p14-dec-unique-1';
    const decRes = await fetch(`${baseUrl}/api/decisions/${sessionId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landToken}` },
      body: JSON.stringify({
        clientEventId: decKey,
        decisionType: 'FREQUENCY_HOPPING',
        targetEntityId: 'land-blue',
        rationale: 'Primary link degraded >75%; executing PACE shift.',
        confidence: 0.78,
        assessedInfoQuality: 0.65,
      }),
    });
    expect(decRes.status).toBe(200);

    const diagRes = await fetch(`${baseUrl}/api/diagnoses/${sessionId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landToken}` },
      body: JSON.stringify({ suspectedCause: 'EW_JAMMING', evidenceText: 'High jamming metric on lnk-hq-land after tick 4' }),
    });
    expect(diagRes.status).toBe(200);
    expect(((await diagRes.json()) as any).isCorrect).toBe(true);

    const probeRes = await fetch(`${baseUrl}/api/probes/${sessionId}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landToken}` },
      body: JSON.stringify({ probeId: 'prb-acc-1', responseText: 'lnk-hq-land degraded; 1 hostile jammer system active' }),
    });
    expect(probeRes.status).toBe(200);

    // Evaluate adaptive difficulty recommendation & instructor review
    const evalRes = await fetch(`${baseUrl}/api/adaptive/${sessionId}/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instToken}` },
      body: JSON.stringify({ forceBypassCooldown: true }),
    });
    expect(evalRes.status).toBe(200);
    const evalData: any = await evalRes.json();
    if (evalData.proposal) {
      const revRes = await fetch(`${baseUrl}/api/adaptive/${sessionId}/proposals/${evalData.proposal.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instToken}` },
        body: JSON.stringify({ decision: 'APPROVE', notes: 'Approved during Phase 14 acceptance check' }),
      });
      expect(revRes.status).toBe(200);
    }

    // ── STEP 6: Network Failure, Disconnect, Reconnect & Idempotency ─────────
    const hqBeforeDisconnect = clientHq.ticks.length;
    clientLand.ws.terminate();
    await new Promise((r) => setTimeout(r, 40));

    // Remaining connected users continue ticking seamlessly
    sessionManager.stepSession(sessionId);
    sessionManager.stepSession(sessionId);
    await new Promise((r) => setTimeout(r, 60));
    expect(clientHq.ticks.length).toBeGreaterThan(hqBeforeDisconnect);

    // Reconnect dropped trainee with REQUEST_SYNC & retry identical clientEventId decision
    clientLand = await connectWs(landToken, true);
    await new Promise((r) => setTimeout(r, 60));
    expect(clientLand.ticks.length).toBeGreaterThanOrEqual(1);

    const dupRetryRes = await fetch(`${baseUrl}/api/decisions/${sessionId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${landToken}` },
      body: JSON.stringify({
        clientEventId: decKey,
        decisionType: 'FREQUENCY_HOPPING',
        targetEntityId: 'land-blue',
        rationale: 'Primary link degraded >75%; executing PACE shift.',
        confidence: 0.78,
        assessedInfoQuality: 0.65,
      }),
    });
    expect(dupRetryRes.status).toBe(200);
    expect(((await dupRetryRes.json()) as any).deduplicated).toBe(true);
    const decCount = db.prepare('SELECT COUNT(*) as c FROM decisions WHERE session_id = ?').get(sessionId) as { c: number };
    expect(decCount.c).toBe(1);

    // ── STEP 7: Exercise Completion & AAR Analytics ──────────────────────────
    const compRes = await fetch(`${baseUrl}/api/sessions/${sessionId}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${instToken}` },
    });
    expect(compRes.status).toBe(200);

    const assessLand = await fetch(`${baseUrl}/api/training/assessment/${sessionId}`, {
      headers: { Authorization: `Bearer ${landToken}` },
    });
    expect(assessLand.status).toBe(200);

    const aarInst = await fetch(`${baseUrl}/api/aar/${sessionId}`, {
      headers: { Authorization: `Bearer ${instToken}` },
    });
    expect(aarInst.status).toBe(200);
    const aarReport = ((await aarInst.json()) as any).report;
    expect(aarReport.provenance.curriculumId).toBe(curriculumId);
    expect(aarReport.provenance.curriculumVersion).toBe(1);
    expect(aarReport.individualMetrics.length).toBe(10);
    expect(aarReport.personalizedFeedback).toBeDefined();

    // ── STEP 8: Historical Replay & Restricted Perspectives ──────────────────
    const replayGtRes = await fetch(`${baseUrl}/api/replay/${sessionId}/state?tick=4&role=WHITE_CELL_DIRECTOR`, {
      headers: { Authorization: `Bearer ${instToken}` },
    });
    expect(replayGtRes.status).toBe(200);
    const replayGt = ((await replayGtRes.json()) as any).state;
    expect(replayGt.groundTruth).toBeDefined();
    expect(replayGt.adaptiveState).toBeDefined();

    const replayTraineeCross = await fetch(`${baseUrl}/api/replay/${sessionId}/state?tick=4&role=HQ_COMMANDER`, {
      headers: { Authorization: `Bearer ${landToken}` },
    });
    expect(replayTraineeCross.status).toBe(403);

    // ── STEP 9: Print(PDF), CSV & JSON Exports with Authorization ────────────
    const expPrint = await fetch(`${baseUrl}/api/aar/${sessionId}/print`, { headers: { Authorization: `Bearer ${instToken}` } });
    expect(expPrint.status).toBe(200);
    const printHtml = await expPrint.text();
    expect(printHtml).toContain('Fictional Operation Amber Corridor');
    expect(printHtml).toContain('CURRICULUM v1');

    const expCsv = await fetch(`${baseUrl}/api/aar/${sessionId}/csv`, { headers: { Authorization: `Bearer ${instToken}` } });
    expect(expCsv.status).toBe(200);
    expect(await expCsv.text()).toContain('CURRICULUM VERSION,1');

    const expJson = await fetch(`${baseUrl}/api/aar/${sessionId}/json`, { headers: { Authorization: `Bearer ${instToken}` } });
    expect(expJson.status).toBe(200);
    expect(((await expJson.json()) as any).exportDigestSha256).toMatch(/^[a-f0-9]{64}$/);

    // Non-member ADMIN & outsider trainee blocked from AAR exports
    expect((await fetch(`${baseUrl}/api/aar/${sessionId}/csv`, { headers: { Authorization: `Bearer ${adminToken}` } })).status).toBe(403);
    expect((await fetch(`${baseUrl}/api/aar/${sessionId}/json`, { headers: { Authorization: `Bearer ${outsiderToken}` } })).status).toBe(403);

    clientHq.ws.close();
    clientLand.ws.close();
    clientAir.ws.close();
    await new Promise((r) => setTimeout(r, 40));

    // ── STEP 10: Audit Verification, Backup, Restart & Isolated Environment Restore ─
    const verifyRes = await fetch(`${baseUrl}/api/admin/audit/verify`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(verifyRes.status).toBe(200);
    expect(((await verifyRes.json()) as any).verification.valid).toBe(true);

    const createBakRes = await fetch(`${baseUrl}/api/admin/backups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ notes: 'Phase 14 Acceptance Golden Backup' }),
    });
    expect(createBakRes.status).toBe(200);
    const bak = ((await createBakRes.json()) as any).backup;

    // Simulate clean restart
    sessionManager.gracefulShutdownFlush();
    reopenDatabase(dbPath);
    sessionManager.init();
    adaptiveManager.registerSessionHooks();

    // Restore backup into SEPARATE isolated DB environment and inspect integrity cleanly
    const isolatedDbPath = path.join(tempRoot, 'isolated_restore_env.db');
    fs.copyFileSync(path.join(backupDir, bak.filename), isolatedDbPath);
    reopenDatabase(isolatedDbPath);
    expect(checkDatabaseIntegrity().ok).toBe(true);
    expect(auditService.verifyChain().valid).toBe(true);
    const restoredSession = db.prepare('SELECT id, status FROM sessions WHERE id = ?').get(sessionId) as any;
    expect(restoredSession.status).toBe('COMPLETED');
    const restoredProv = db.prepare('SELECT * FROM aar_provenance WHERE session_id = ?').get(sessionId) as any;
    expect(restoredProv.curriculum_version).toBe(1);

    // Return live handle cleanly to primary DB before next test
    reopenDatabase(dbPath);
    sessionManager.init();
    adaptiveManager.registerSessionHooks();
  });

  it('2. Executes Dedicated 15-Vector Security Acceptance Regression Suite (Auth, RBAC, Isolation, Headers, Expiry, Limits & Logs)', async () => {
    clearLimiters();

    // 1. Unauthenticated access -> 401
    for (const url of ['/api/rooms', '/api/admin/overview', `/api/aar/${sessionId}`, '/api/training/curriculums', '/api/scenarios']) {
      const r = await app.inject({ method: 'GET', url });
      expect(r.statusCode).toBe(401);
    }

    // 2. Unauthorized instructor controls by trainee -> 403
    expect((await app.inject({ method: 'POST', url: `/api/sessions/${sessionId}/inject`, headers: { authorization: `Bearer ${landToken}` }, payload: { type: 'EW_JAMMING' } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PUT', url: `/api/adaptive/${sessionId}/config`, headers: { authorization: `Bearer ${landToken}` }, payload: { enabled: false } })).statusCode).toBe(403);

    // 3. Role escalation attempts -> 403
    expect((await app.inject({ method: 'PATCH', url: '/api/auth/me/profile', headers: { authorization: `Bearer ${hqToken}` }, payload: { systemRole: 'ADMIN' } })).statusCode).toBe(403);

    // 4. Cross-room access -> 403
    expect((await app.inject({ method: 'GET', url: `/api/decisions/${sessionId}`, headers: { authorization: `Bearer ${outsiderToken}` } })).statusCode).toBe(403);

    // 5 & 6. Ground truth & replay perspective restrictions -> 403
    expect((await app.inject({ method: 'GET', url: `/api/replay/${sessionId}/events`, headers: { authorization: `Bearer ${hqToken}` } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/replay/${sessionId}/state?tick=2&role=WHITE_CELL_DIRECTOR`, headers: { authorization: `Bearer ${hqToken}` } })).statusCode).toBe(403);

    // 7. Least-privilege separation fixes (P14-DEF-01): ADMIN denied tactical decisions, diagnoses, probes & AARs without enrollment
    expect((await app.inject({ method: 'GET', url: `/api/decisions/${sessionId}`, headers: { authorization: `Bearer ${adminToken}` } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/diagnoses/${sessionId}`, headers: { authorization: `Bearer ${adminToken}` } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/probes/${sessionId}`, headers: { authorization: `Bearer ${adminToken}` } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: `/api/aar/${sessionId}`, headers: { authorization: `Bearer ${adminToken}` } })).statusCode).toBe(403);

    // 8. Export authorization -> 403 for outsiders / trainees targeting another officer
    expect((await app.inject({ method: 'GET', url: '/api/admin/audit/export', headers: { authorization: `Bearer ${instToken}` } })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/training/history/export?userId=usr-land-cmd', headers: { authorization: `Bearer ${hqToken}` } })).statusCode).toBe(403);

    // 9. WebSocket authentication & ?token= rejection -> 4001
    const wsTokenRejectCode = await new Promise<number>((resolve) => {
      const ws = new WebSocketClient(`${wsUrl}?token=${landToken}`);
      ws.on('close', (code: number) => resolve(code));
    });
    expect(wsTokenRejectCode).toBe(4001);

    // 10. Forged client role headers ignored cleanly (e.g. X-Role: WHITE_CELL_DIRECTOR ignored)
    const forgedHdrRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/inject`,
      headers: {
        authorization: `Bearer ${landToken}`,
        'x-role': 'WHITE_CELL_DIRECTOR',
        'x-system-role': 'INSTRUCTOR',
      },
      payload: { type: 'EW_JAMMING' },
    });
    expect(forgedHdrRes.statusCode).toBe(403);

    // 11. Session expiration & logout token revocation
    const tempAuth = authService.authenticateUser({ username: 'p14_air', password: 'P14#Pass2026' })!;
    await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { authorization: `Bearer ${tempAuth.token}` } });
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: { authorization: `Bearer ${tempAuth.token}` } })).statusCode).toBe(401);

    // 12 & 13. Repeated auth failures hit 429 rate limit
    try {
      let hit429 = false;
      for (let i = 0; i < 8; i++) {
        const failRes = await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          payload: { username: 'p14_hq', password: 'WrongPassword#999' },
        });
        if (failRes.statusCode === 429) {
          hit429 = true;
          break;
        }
      }
      expect(hit429).toBe(true);
    } finally {
      loginRateLimiter.clearAll();
    }

    // 14. Audit log modification blocked -> 403
    const firstAudit = auditService.query({ pageSize: 1 }).items[0];
    expect((await app.inject({ method: 'DELETE', url: `/api/admin/audit/${firstAudit.id}`, headers: { authorization: `Bearer ${adminToken}` } })).statusCode).toBe(403);

    // 15. Sensitive info absent from application logs and audit store
    const dumpedLogs = JSON.stringify(logger.getRecentLogs(200));
    const dumpedAudits = JSON.stringify(auditService.query({ pageSize: 100 }).items);
    expect(dumpedLogs).not.toContain('P14#Pass2026');
    expect(dumpedLogs).not.toContain('WrongPassword#999');
    expect(dumpedAudits).not.toContain('WrongPassword#999');
    expect(dumpedAudits).not.toContain(adminToken);
  });
});
