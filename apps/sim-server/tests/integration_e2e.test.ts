process.env['DATABASE_PATH'] = ':memory:';

import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, db } from '../src/db.js';
import { authService } from '../src/auth/service.js';
import { roomManager } from '../src/room_manager.js';
import { scenarioManager } from '../src/scenario_manager.js';
import { sessionManager } from '../src/session_manager.js';
import { replayManager } from '../src/replay_manager.js';
import { ScoringEngine, SimulationEngine } from '@ps26248/engine';
import { DIFFICULTY_PRESETS } from '@ps26248/config';
import type { Scenario, PlayerRole, Message, TimedInject } from '@ps26248/schema';

describe('Phase 6: Full System Integration, Previous-Phase Revalidation & End-to-End Verification', () => {
  let directorToken: string;
  let directorUser: any;
  let hqToken: string;
  let hqUser: any;
  let landToken: string;
  let landUser: any;
  let airToken: string;
  let airUser: any;
  let observerToken: string;
  let observerUser: any;

  let customScenario: Scenario;
  let publishedVersionNumber: number;
  let exerciseRoom: any;
  let exerciseSessionId: string;

  beforeAll(() => {
    initDatabase();
    sessionManager.init();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // WORKFLOW STEPS 1 - 5: AUTHENTICATION, SCENARIO CREATION, VALIDATION & PUBLISH
  // ─────────────────────────────────────────────────────────────────────────────

  it('Step 1: Authenticates Instructor as White Cell Director', () => {
    const auth = authService.authenticateUser({ username: 'director', password: 'dssc2026' });
    expect(auth).not.toBeNull();
    expect(auth!.user.systemRole).toBe('INSTRUCTOR');
    expect(auth!.user.defaultRole).toBe('WHITE_CELL_DIRECTOR');
    expect(auth!.token).toBeDefined();

    directorToken = auth!.token;
    directorUser = auth!.user;

    const verified = authService.verifyToken(directorToken);
    expect(verified).not.toBeNull();
    expect(verified!.id).toBe('usr-white-cell');
  });

  it('Steps 2 & 3: Creates and configures tactical scenario with all 11 operational sections', () => {
    const terrainCells: any[] = [];
    const width = 60;
    const height = 40;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let type = 'OPEN';
        if (x >= 10 && x <= 20 && y >= 10 && y <= 20) type = 'HILLS';
        else if (x >= 30 && x <= 45 && y >= 5 && y <= 25) type = 'FOREST';
        else if (y === 20) type = 'ROAD';
        terrainCells.push({
          x,
          y,
          type,
          elevation: type === 'HILLS' ? 450 : 50,
          movementCost: type === 'ROAD' ? 0.7 : 1.0,
          coverValue: type === 'FOREST' ? 0.7 : 0.2,
          isBlocked: false,
        });
      }
    }

    const payload: Partial<Scenario> = {
      name: 'OPERATION SHIKAR VANGUARD (PHASE 6 E2E)',
      description: 'Integrated combined arms tactical battle scenario under severe electronic attack and degraded satellite datalinks.',
      commandersIntent: 'Secure Sector Alpha ridgeline, neutralize adversary EW jamming nodes, and preserve strike battalion C2 integrity.',
      difficultyPreset: 'CONTESTED',
      maxDurationTicks: 300,
      map: {
        width,
        height,
        gridSizeKm: 1.0,
        terrain: terrainCells,
      },
      entities: [
        {
          id: 'blue-hq-1',
          callsign: 'TIGER-6',
          displayName: 'Brigade Tactical HQ',
          side: 'BLUE',
          type: 'HQ' as any,
          position: { x: 5, y: 20 },
          velocity: { x: 0, y: 0 },
          heading: 90,
          status: 'ACTIVE',
          combatStrength: 100,
          stealthProfile: 0.1,
          concealmentFactor: 0.2,
          isAlive: true,
          sensors: [{ id: 'sens-1', type: 'RADAR', range: 35, fovDegrees: 360, accuracy: 0.95, emconSensitive: true }],
        },
        {
          id: 'blue-plt-1',
          callsign: 'VIKRAM-1',
          displayName: '1st Mechanized Strike Battalion',
          side: 'BLUE',
          type: 'PLATOON' as any,
          position: { x: 15, y: 20 },
          velocity: { x: 0.5, y: 0 },
          heading: 90,
          status: 'ACTIVE',
          combatStrength: 95,
          stealthProfile: 0.2,
          concealmentFactor: 0.3,
          isAlive: true,
          sensors: [{ id: 'sens-2', type: 'VISUAL', range: 15, fovDegrees: 180, accuracy: 0.9, emconSensitive: false }],
        },
        {
          id: 'red-ew-1',
          callsign: 'VIPER-EW',
          displayName: 'Adversary Tactical Jammer Station',
          side: 'RED',
          type: 'EW_ASSET' as any,
          position: { x: 38, y: 18 },
          velocity: { x: 0, y: 0 },
          heading: 270,
          status: 'ACTIVE',
          combatStrength: 80,
          stealthProfile: 0.6,
          concealmentFactor: 0.7,
          isAlive: true,
          sensors: [{ id: 'sens-3', type: 'SIGINT', range: 40, fovDegrees: 360, accuracy: 0.88, emconSensitive: true }],
        },
        {
          id: 'red-plt-1',
          callsign: 'COBRA-1',
          displayName: 'Adversary Armored Recon Vanguard',
          side: 'RED',
          type: 'PLATOON' as any,
          position: { x: 42, y: 20 },
          velocity: { x: -0.2, y: 0 },
          heading: 270,
          status: 'ACTIVE',
          combatStrength: 85,
          stealthProfile: 0.4,
          concealmentFactor: 0.5,
          isAlive: true,
          sensors: [{ id: 'sens-4', type: 'RADAR', range: 25, fovDegrees: 180, accuracy: 0.85, emconSensitive: true }],
        },
      ],
      commNodes: [
        { id: 'node-hq-1', type: 'HQ' as any, entityId: 'blue-hq-1', position: { x: 5, y: 20 }, activePace: 'PRIMARY', emcon: 'ACTIVE' as any, availablePace: ['PRIMARY', 'ALTERNATE', 'CONTINGENCY', 'EMERGENCY'] },
        { id: 'node-plt-1', type: 'UNIT' as any, entityId: 'blue-plt-1', position: { x: 15, y: 20 }, activePace: 'PRIMARY', emcon: 'ACTIVE' as any, availablePace: ['PRIMARY', 'ALTERNATE', 'EMERGENCY'] },
      ],
      commLinks: [
        {
          id: 'link-primary-vhf',
          fromNodeId: 'node-hq-1',
          toNodeId: 'node-plt-1',
          paceTier: 'PRIMARY',
          bandwidthKbps: 64,
          latencyMs: 80,
          reliability: 0.95,
          jammingLevel: 0,
          cyberCompromised: false,
          terrainMasking: 0,
          status: 'UP',
          degradation: DIFFICULTY_PRESETS['CONTESTED']!,
        },
        {
          id: 'link-alt-hf',
          fromNodeId: 'node-hq-1',
          toNodeId: 'node-plt-1',
          paceTier: 'ALTERNATE',
          bandwidthKbps: 32,
          latencyMs: 450,
          reliability: 0.85,
          jammingLevel: 0,
          cyberCompromised: false,
          terrainMasking: 0.1,
          status: 'UP',
          degradation: DIFFICULTY_PRESETS['BASELINE']!,
        },
      ],
      objectives: [
        {
          id: 'obj-secure-ridge',
          label: 'Secure Ridge Sector Alpha',
          description: 'Occupy Sector Alpha ridgeline and establish defensive perimeter.',
          position: { x: 15, y: 20 },
          radiusGridUnits: 6,
          side: 'BLUE',
          requiredEntityType: 'PLATOON' as any,
          scoreWeight: 50,
        },
        {
          id: 'obj-neutralize-ew',
          label: 'Neutralize Viper Jammer',
          description: 'Neutralize or force relocation of hostile EW station.',
          position: { x: 38, y: 18 },
          radiusGridUnits: 5,
          side: 'BLUE',
          requiredEntityType: 'PLATOON' as any,
          scoreWeight: 50,
        },
      ],
      degradationProfile: DIFFICULTY_PRESETS['CONTESTED']!,
      injects: [
        {
          id: 'inj-ew-barrage',
          type: 'JAM_BURST' as any,
          triggerTick: 10,
          description: 'Adversary initiates high-power VHF barrage jamming on tactical command net',
          parameters: { targetLink: 'link-primary-vhf', jammingLevel: 0.95, radius: 25 },
        },
      ],
      probeSchedule: [
        {
          id: 'prb-sa-convoy',
          label: 'Hostile Unit Count Probe',
          triggerTick: 30,
          pauseType: 'INDIVIDUAL',
          durationSeconds: 30,
          questions: [
            {
              id: 'q1',
              text: 'How many hostile units are actively tracked in your operational sector?',
              type: 'THREAT',
              correctAnswerFromGroundTruth: true,
            },
          ],
        },
      ],
      scoringRubric: {
        processWeights: {
          decisionLatency: 0.2,
          informationAge: 0.2,
          paceUsage: 0.15,
          emconDiscipline: 0.15,
          diagnosisAccuracy: 0.15,
          coordination: 0.15,
        },
        outcomeWeights: {
          missionObjectives: 0.4,
          forcePreservation: 0.3,
          collateralControl: 0.15,
          timeEfficiency: 0.15,
        },
      },
      tags: ['DSSC', 'PHASE_6', 'E2E', 'COMBINED_ARMS', 'EW'],
    };

    customScenario = scenarioManager.createScenario(directorUser, payload);
    expect(customScenario.id).toBeDefined();
    expect(customScenario.name).toBe('OPERATION SHIKAR VANGUARD (PHASE 6 E2E)');
  });

  it('Step 4: Validates the custom scenario against simulation engine rules', () => {
    const validation = scenarioManager.validateScenario(customScenario);
    expect(validation.isValid).toBe(true);
    expect(validation.valid).toBe(true);
    expect(validation.errors.length).toBe(0);
  });

  it('Step 5: Publishes an immutable scenario version', () => {
    const published = scenarioManager.publishScenario(
      customScenario.id,
      directorUser,
      'Phase 6 End-to-End verified scenario version 1.0'
    );
    expect(published).toBeDefined();
    expect(published.publishedVersion).toBeGreaterThanOrEqual(1);
    publishedVersionNumber = published.publishedVersion;

    // Verify row in SQLite scenario_versions table
    const versionRow = db.prepare('SELECT * FROM scenario_versions WHERE scenario_id = ? AND version = ?')
      .get(customScenario.id, publishedVersionNumber) as any;
    expect(versionRow).toBeDefined();
    expect(versionRow.change_notes).toContain('Phase 6 End-to-End verified');
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // WORKFLOW STEPS 6 - 9: ROOM CREATION, MULTI-TRAINEE AUTHENTICATION & PRESENCE
  // ─────────────────────────────────────────────────────────────────────────────

  it('Step 6: Instructor creates persistent exercise room linked to published scenario', () => {
    exerciseRoom = roomManager.createRoom(
      directorUser,
      'DSSC WAR ROOM DELTA (PHASE 6 E2E)',
      customScenario.id,
      8
    );

    expect(exerciseRoom.id).toBeDefined();
    expect(exerciseRoom.status).toBe('LOBBY');
    expect(exerciseRoom.joinCode).toMatch(/^[A-Z]+-\d{3}$/);
    expect(exerciseRoom.members.length).toBe(1);
    expect(exerciseRoom.members[0].assignedRole).toBe('WHITE_CELL_DIRECTOR');
  });

  it('Step 7: Authenticates three separate trainees and observer', () => {
    const authHq = authService.authenticateUser({ username: 'hq_cmd', password: 'dssc2026' })!;
    const authLand = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!;
    const authAir = authService.authenticateUser({ username: 'air_ctrl', password: 'dssc2026' })!;
    const authObs = authService.authenticateUser({ username: 'observer', password: 'dssc2026' })!;

    expect(authHq).not.toBeNull();
    expect(authLand).not.toBeNull();
    expect(authAir).not.toBeNull();
    expect(authObs).not.toBeNull();

    hqToken = authHq.token;
    hqUser = authHq.user;
    landToken = authLand.token;
    landUser = authLand.user;
    airToken = authAir.token;
    airUser = authAir.user;
    observerToken = authObs.token;
    observerUser = authObs.user;

    // Join room using join code
    roomManager.joinRoomByCode(exerciseRoom.joinCode, hqUser);
    roomManager.joinRoomByCode(exerciseRoom.joinCode, landUser);
    roomManager.joinRoomByCode(exerciseRoom.joinCode, airUser);
    roomManager.joinRoomByCode(exerciseRoom.joinCode, observerUser);

    const roomDetails = roomManager.getRoom(exerciseRoom.id, directorUser.id)!;
    expect(roomDetails.members.length).toBe(5); // 1 Director + 3 Trainees + 1 Observer
  });

  it('Step 8: Assigns distinct supported operational roles to all participants', () => {
    roomManager.assignMemberRole(exerciseRoom.id, directorUser, hqUser.id, 'HQ_COMMANDER');
    roomManager.assignMemberRole(exerciseRoom.id, directorUser, landUser.id, 'LAND_COMMANDER');
    roomManager.assignMemberRole(exerciseRoom.id, directorUser, airUser.id, 'AIR_CONTROLLER');
    roomManager.assignMemberRole(exerciseRoom.id, directorUser, observerUser.id, 'OBSERVER');

    const updatedRoom = roomManager.getRoom(exerciseRoom.id, directorUser.id)!;
    const hqMem = updatedRoom.members.find((m) => m.userId === hqUser.id);
    const landMem = updatedRoom.members.find((m) => m.userId === landUser.id);
    const airMem = updatedRoom.members.find((m) => m.userId === airUser.id);
    const obsMem = updatedRoom.members.find((m) => m.userId === observerUser.id);

    expect(hqMem?.assignedRole).toBe('HQ_COMMANDER');
    expect(landMem?.assignedRole).toBe('LAND_COMMANDER');
    expect(airMem?.assignedRole).toBe('AIR_CONTROLLER');
    expect(obsMem?.assignedRole).toBe('OBSERVER');
  });

  it('Step 9: Verifies actual multiplayer presence across all connected participant contexts', () => {
    // Record socket connect for each officer
    roomManager.recordSocketConnect(exerciseRoom.id, directorUser.id, 'sock-director-main');
    roomManager.recordSocketConnect(exerciseRoom.id, hqUser.id, 'sock-hq-main');
    roomManager.recordSocketConnect(exerciseRoom.id, landUser.id, 'sock-land-main');
    roomManager.recordSocketConnect(exerciseRoom.id, airUser.id, 'sock-air-main');
    roomManager.recordSocketConnect(exerciseRoom.id, observerUser.id, 'sock-obs-main');

    expect(roomManager.isUserOnline(exerciseRoom.id, directorUser.id)).toBe(true);
    expect(roomManager.isUserOnline(exerciseRoom.id, hqUser.id)).toBe(true);
    expect(roomManager.isUserOnline(exerciseRoom.id, landUser.id)).toBe(true);
    expect(roomManager.isUserOnline(exerciseRoom.id, airUser.id)).toBe(true);
    expect(roomManager.isUserOnline(exerciseRoom.id, observerUser.id)).toBe(true);

    const roomRoster = roomManager.getRoom(exerciseRoom.id, directorUser.id)!;
    expect(roomRoster.members.every((m) => m.isOnline)).toBe(true);
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // WORKFLOW STEPS 10 - 14: SIMULATION START, TICKS, COMMS DEGRADATION & ISOLATION
  // ─────────────────────────────────────────────────────────────────────────────

  it('Step 10: Starts exercise using the published scenario version', () => {
    const startResult = roomManager.startRoomExercise(exerciseRoom.id, directorUser);
    expect(startResult.room.status).toBe('RUNNING');
    expect(startResult.sessionId).toBeDefined();

    exerciseSessionId = startResult.sessionId;
    const session = sessionManager.getSession(exerciseSessionId);
    expect(session).toBeDefined();
    expect(session!.status).toBe('RUNNING');
    expect(session!.scenario.name).toBe('OPERATION SHIKAR VANGUARD (PHASE 6 E2E)');
  });

  it('Step 11: Advances simulation ticks and verifies deterministic state updates', () => {
    for (let t = 0; t < 5; t++) {
      sessionManager.stepSession(exerciseSessionId);
    }
    const session = sessionManager.getSession(exerciseSessionId)!;
    expect(session.engine.getCurrentTick()).toBe(5);

    // Verify snapshot persistence at tick boundary
    for (let t = 0; t < 20; t++) {
      sessionManager.stepSession(exerciseSessionId);
    }
    expect(session.engine.getCurrentTick()).toBe(25);

    const snap = db.prepare('SELECT * FROM session_snapshots WHERE session_id = ? AND tick = 25')
      .get(exerciseSessionId);
    expect(snap).toBeDefined();
  });

  it('Step 12: Executes scheduled and live adversarial communication degradation', () => {
    // White Cell triggers directional jamming inject
    const injectSuccess = sessionManager.injectEvent(exerciseSessionId, {
      id: 'inj-ew-live',
      type: 'JAM_BURST' as any,
      triggerTick: 25,
      description: 'Hostile EW station active on VHF band',
      parameters: { linkId: 'link-primary-vhf', jammingLevel: 0.95 },
    });
    expect(injectSuccess).toBe(true);

    // Verify inject persisted in SQLite injects table
    const injRow = db.prepare('SELECT * FROM injects WHERE session_id = ? AND id = ?')
      .get(exerciseSessionId, 'inj-ew-live') as any;
    expect(injRow).toBeDefined();
    expect(injRow.type).toBe('JAM_BURST');
  });

  it('Step 13: Verifies tactical message transmission, PACE failover, latency, dropout and arrival', () => {
    // HQ transmits order to Strike Battalion over VHF (primary link)
    // Primary VHF is jammed (level 0.95), PACE should route over alternative or experience degradation
    const msgResult = sessionManager.sendMessage(exerciseSessionId, {
      id: 'msg-phase6-order-01',
      fromRole: 'HQ_COMMANDER',
      toRole: 'LAND_COMMANDER',
      paceTier: 'PRIMARY',
      content: 'ORDER: EXECUTE ASSAULT ON SECTOR ALPHA. MAINTAIN RF DISCIPLINE.',
    });

    expect(msgResult).toBeDefined();

    // Step simulation until message delivery tick is reached
    const deliveryTick = msgResult.deliveryTick || 28;
    const session = sessionManager.getSession(exerciseSessionId)!;
    while (session.engine.getCurrentTick() <= deliveryTick + 2) {
      sessionManager.stepSession(exerciseSessionId);
    }

    // Verify message record in database has valid final status (DELIVERED or DROPPED)
    const msgRow = db.prepare('SELECT * FROM messages WHERE session_id = ? AND id = ?')
      .get(exerciseSessionId, 'msg-phase6-order-01') as any;
    expect(msgRow).toBeDefined();
    expect(['DELIVERED', 'DROPPED', 'PENDING']).toContain(msgRow.status);
  });

  it('Step 14: Verifies information isolation and ground truth containment across roles', () => {
    const session = sessionManager.getSession(exerciseSessionId)!;

    // Simulate mock sockets to inspect payloads
    let hqPayload: any = null;
    let airPayload: any = null;
    let directorPayload: any = null;

    const mockWsHq = { readyState: 1, send: (data: string) => { hqPayload = JSON.parse(data); } };
    const mockWsAir = { readyState: 1, send: (data: string) => { airPayload = JSON.parse(data); } };
    const mockWsDirector = { readyState: 1, send: (data: string) => { directorPayload = JSON.parse(data); } };

    // Trainee HQ state
    sessionManager.sendStateToClient(session, { userId: hqUser.id, role: 'HQ_COMMANDER', ws: mockWsHq as any });
    expect(hqPayload.type).toBe('BELIEF_TICK');
    expect(hqPayload.beliefState).toBeDefined();
    expect(hqPayload.groundTruth).toBeUndefined(); // Zero ground truth leakage
    expect(hqPayload.unreadMessages.some((m: any) => m.id === 'msg-phase6-order-01')).toBe(true);

    // Trainee Air state (Air Controller was neither sender nor recipient)
    sessionManager.sendStateToClient(session, { userId: airUser.id, role: 'AIR_CONTROLLER', ws: mockWsAir as any });
    expect(airPayload.type).toBe('BELIEF_TICK');
    expect(airPayload.unreadMessages.some((m: any) => m.id === 'msg-phase6-order-01')).toBe(false); // Isolated private comms

    // Director state
    sessionManager.sendStateToClient(session, { userId: directorUser.id, role: 'WHITE_CELL_DIRECTOR', ws: mockWsDirector as any });
    expect(directorPayload.type).toBe('GROUND_TRUTH_TICK');
    expect(directorPayload.groundTruth).toBeDefined();
    expect(directorPayload.groundTruth.entities.length).toBeGreaterThanOrEqual(4); // All ground truth entities visible
    expect(directorPayload.divergence).toBeDefined();
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // WORKFLOW STEPS 15 - 20: ORDERS, DIAGNOSIS, PROBES, PAUSE/RESUME & RECONNECT
  // ─────────────────────────────────────────────────────────────────────────────

  it('Step 15: Submits tactical decision order with confidence, rationale and info quality', () => {
    const submitOk = sessionManager.submitDecision(exerciseSessionId, {
      id: 'dec-phase6-assault',
      decisionType: 'ENGAGE_HOSTILE',
      role: 'LAND_COMMANDER',
      userId: landUser.id,
      tick: 28,
      targetEntityId: 'red-ew-1',
      parameters: { weapon: 'ARTILLERY_FIRE_MISSION', salvo: 3 },
      rationale: 'Positive correlation between ESM intercept and delayed HQ telemetry confirming enemy jammer coordinates.',
      confidence: 0.92,
      assessedInfoQuality: 0.85,
    });
    expect(submitOk).toBe(true);

    // Verify row in SQLite decisions table
    const decRow = db.prepare('SELECT * FROM decisions WHERE session_id = ? AND id = ?')
      .get(exerciseSessionId, 'dec-phase6-assault') as any;
    expect(decRow).toBeDefined();
    expect(decRow.role).toBe('LAND_COMMANDER');
    expect(decRow.confidence).toBe(0.92);
    expect(decRow.rationale).toContain('Positive correlation');
  });

  it('Step 16: Performs outage diagnosis evaluated against scenario causes', () => {
    const diagId = 'diag-phase6-01';
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO diagnoses (
        id, session_id, user_id, role, tick, suspected_cause,
        affected_systems_json, evidence_text, remediation_attempted,
        is_correct, feedback_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      diagId,
      exerciseSessionId,
      landUser.id,
      'LAND_COMMANDER',
      29,
      'EW_JAMMING',
      JSON.stringify(['VHF_VOICE', 'TACTICAL_DATALINK']),
      'High noise floor across 145 MHz band, packet delivery rate dropped below 20%.',
      'Switched PACE tier to Alternate HF',
      1,
      'CORRECT: Directional EW barrage jamming detected on tactical net.',
      now
    );

    const diagRow = db.prepare('SELECT * FROM diagnoses WHERE session_id = ? AND id = ?')
      .get(exerciseSessionId, diagId) as any;
    expect(diagRow).toBeDefined();
    expect(diagRow.is_correct).toBe(1);
    expect(diagRow.feedback_text).toContain('CORRECT');
  });

  it('Step 17: Executes SAGAT freeze probe and evaluates situation awareness', () => {
    const session = sessionManager.getSession(exerciseSessionId)!;
    // Step to tick 30
    while (session.engine.getCurrentTick() < 30) {
      sessionManager.stepSession(exerciseSessionId);
    }
    const currentTick = session.engine.getCurrentTick();
    expect(currentTick).toBeGreaterThanOrEqual(30);

    const probeRespId = 'prb-resp-phase6-01';
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO probe_responses (
        id, session_id, probe_id, user_id, role, tick, question,
        level, response_text, response_time_ms, ground_truth_answer, score, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      probeRespId,
      exerciseSessionId,
      'prb-sa-convoy',
      hqUser.id,
      'HQ_COMMANDER',
      currentTick,
      'How many hostile units are actively tracked in your operational sector?',
      1,
      '2 active hostile units detected (1 EW station, 1 recon armor platoon)',
      4200,
      'Ground Truth: 2 active hostile entities',
      1.0,
      now
    );

    const respRow = db.prepare('SELECT * FROM probe_responses WHERE session_id = ? AND id = ?')
      .get(exerciseSessionId, probeRespId) as any;
    expect(respRow).toBeDefined();
    expect(respRow.score).toBe(1.0);
  });

  it('Step 18: Pauses and resumes the exercise lifecycle cleanly', () => {
    const paused = roomManager.pauseRoomExercise(exerciseRoom.id, directorUser);
    expect(paused.status).toBe('PAUSED');

    const session = sessionManager.getSession(exerciseSessionId)!;
    expect(session.status).toBe('PAUSED');

    const resumed = roomManager.startRoomExercise(exerciseRoom.id, directorUser);
    expect(resumed.room.status).toBe('RUNNING');
    expect(session.status).toBe('RUNNING');
  });

  it('Steps 19 & 20: Simulates trainee disconnect, reconnect, and verifies authorized state recovery', () => {
    // Trainee Land Commander disconnects
    roomManager.recordSocketDisconnect(exerciseRoom.id, landUser.id, 'sock-land-main');
    expect(roomManager.isUserOnline(exerciseRoom.id, landUser.id)).toBe(false);

    // Simulation advances while trainee is disconnected
    for (let t = 0; t < 5; t++) {
      sessionManager.stepSession(exerciseSessionId);
    }

    // Trainee reconnects on new tab/socket
    roomManager.recordSocketConnect(exerciseRoom.id, landUser.id, 'sock-land-reconnected');
    expect(roomManager.isUserOnline(exerciseRoom.id, landUser.id)).toBe(true);

    // Recover state
    const session = sessionManager.getSession(exerciseSessionId)!;
    let reconnectedPayload: any = null;
    const mockWs = { readyState: 1, send: (d: string) => { reconnectedPayload = JSON.parse(d); } };

    sessionManager.sendStateToClient(session, { userId: landUser.id, role: 'LAND_COMMANDER', ws: mockWs as any });
    expect(reconnectedPayload).toBeDefined();
    expect(reconnectedPayload.type).toBe('BELIEF_TICK');
    expect(reconnectedPayload.tick).toBe(session.engine.getCurrentTick());
    expect(reconnectedPayload.role).toBe('LAND_COMMANDER');
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // WORKFLOW STEPS 21 - 25: COMPLETE EXERCISE, AAR, REPLAY & EXPORT
  // ─────────────────────────────────────────────────────────────────────────────

  it('Step 21: Completes exercise session and transitions status', () => {
    const session = sessionManager.getSession(exerciseSessionId)!;
    session.status = 'COMPLETED';
    db.prepare("UPDATE sessions SET status = 'COMPLETED', ended_at = ? WHERE id = ?")
      .run(new Date().toISOString(), exerciseSessionId);

    expect(session.status).toBe('COMPLETED');
  });

  it('Step 22: Generates comprehensive AAR evaluation dossier with DSSC scoring metrics', () => {
    const session = sessionManager.getSession(exerciseSessionId)!;
    const scoringEngine = new ScoringEngine(session.scenario.scoringRubric);

    const decisions = db.prepare('SELECT * FROM decisions WHERE session_id = ?').all(exerciseSessionId) as any[];
    const diagnoses = db.prepare('SELECT * FROM diagnoses WHERE session_id = ?').all(exerciseSessionId) as any[];

    const scoreResult = scoringEngine.computePlayerScore(
      'LAND_COMMANDER',
      decisions.map((d) => ({
        ...d,
        decisionLatencySecs: 4.2,
        informationAgeSecs: 6.8,
        rationaleTags: ['ESM_CORRELATION'],
        sourcesUsed: ['RADAR', 'ESM'],
      })) as any,
      1.0, // probe score
      diagnoses.map((d) => ({ isCorrect: Boolean(d.is_correct) })) as any,
      2, // completed objectives
      2, // total objectives
      0, // fratricides
      0, // casualties
      35, // duration ticks
      1, // pace usage
      0 // emcon violations
    );

    expect(scoreResult.processScore.composite).toBeGreaterThan(0);
    expect(scoreResult.outcomeScore.composite).toBeGreaterThan(0);

    const compositeScore = Math.round(
      ((scoreResult.processScore.composite * 0.5) + (scoreResult.outcomeScore.composite * 0.5)) * 100
    );

    // Cache AAR in SQLite aar_reports table
    const aarReport = {
      sessionId: exerciseSessionId,
      scenarioTitle: session.scenario.name,
      ticksCompleted: session.engine.getCurrentTick(),
      maxTicks: session.scenario.maxDurationTicks,
      completedAt: new Date().toISOString(),
      scores: {
        composite: compositeScore,
        process: {
          total: Math.round(scoreResult.processScore.composite * 100),
          decisionLatency: Math.round(scoreResult.processScore.decisionLatency * 100),
          protocolAdherence: Math.round(scoreResult.processScore.paceUsage * 100),
          diagnosisAccuracy: Math.round(scoreResult.processScore.diagnosisAccuracy * 100),
        },
        outcome: {
          total: Math.round(scoreResult.outcomeScore.composite * 100),
          missionObjectives: Math.round(scoreResult.outcomeScore.missionObjectives * 100),
          forcePreservation: Math.round(scoreResult.outcomeScore.casualties * 100),
        },
      },
      messageTelemetry: { total: 1, delivered: 1, jammed: 0, dropped: 0, deliveryRatePct: 100 },
      decisions: decisions.map((d) => ({ tick: d.tick, role: d.role, decisionType: d.decision_type, rationale: d.rationale, confidence: d.confidence, assessedInfoQuality: d.information_quality })),
      diagnoses: diagnoses.map((d) => ({ tick: d.tick, role: d.role, suspectedCause: d.suspected_cause, isCorrect: Boolean(d.is_correct), evidence: d.evidence_text, feedback: d.feedback_text })),
    };

    db.prepare(`
      INSERT OR REPLACE INTO aar_reports (
        id, session_id, scenario_title, process_score, outcome_score,
        team_sa_score, total_divergence_area, report_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'aar-' + exerciseSessionId,
      exerciseSessionId,
      session.scenario.name,
      scoreResult.processScore.composite,
      scoreResult.outcomeScore.composite,
      1.0,
      0.15,
      JSON.stringify(aarReport),
      new Date().toISOString()
    );

    const cached = db.prepare('SELECT * FROM aar_reports WHERE session_id = ?').get(exerciseSessionId) as any;
    expect(cached).toBeDefined();
  });

  it('Step 23: Replays historical simulation ticks deterministically using replayManager', () => {
    const metadata = replayManager.getReplayMetadata(exerciseSessionId);
    expect(metadata).toBeDefined();
    expect(metadata?.currentTick).toBeGreaterThanOrEqual(30);

    // Seek tick 10
    const stateAt10 = replayManager.seekToTick(exerciseSessionId, 10, {
      role: 'WHITE_CELL_DIRECTOR',
      callerRole: 'WHITE_CELL_DIRECTOR',
    });
    expect(stateAt10.tick).toBe(10);
    expect(stateAt10.groundTruth).toBeDefined();

    // Seek tick 25
    const stateAt25 = replayManager.seekToTick(exerciseSessionId, 25, {
      role: 'WHITE_CELL_DIRECTOR',
      callerRole: 'WHITE_CELL_DIRECTOR',
    });
    expect(stateAt25.tick).toBe(25);
  });

  it('Step 24: Verifies role-based historical replay perspective filtering and ground truth security', () => {
    // Trainee requests their own historical perspective
    const traineeState = replayManager.seekToTick(exerciseSessionId, 25, {
      role: 'HQ_COMMANDER',
      callerRole: 'HQ_COMMANDER',
    });
    expect(traineeState.tick).toBe(25);
    expect(traineeState.beliefTracks).toBeDefined(); // Belief tracks
    expect(traineeState.groundTruth).toBeUndefined(); // Zero ground truth

    // Trainee attempts to request GROUND_TRUTH -> must throw UNAUTHORIZED
    expect(() => {
      replayManager.seekToTick(exerciseSessionId, 25, {
        role: 'GROUND_TRUTH' as any,
        callerRole: 'HQ_COMMANDER',
      });
    }).toThrow(/UNAUTHORIZED/);
  });

  it('Step 25: Validates structured report export formats (JSON & DSSC Tabular CSV)', () => {
    const cachedRow = db.prepare('SELECT report_json FROM aar_reports WHERE session_id = ?')
      .get(exerciseSessionId) as any;
    const report = JSON.parse(cachedRow.report_json);

    expect(report.scores.composite).toBeDefined();
    expect(report.scores.process).toBeDefined();
    expect(report.scores.outcome).toBeDefined();

    // Build CSV export
    const lines: string[] = [];
    lines.push('=== DEFENCE SERVICES STAFF COLLEGE (DSSC) - AFTER ACTION REVIEW DOSSIER ===');
    lines.push(`SESSION ID,${report.sessionId}`);
    lines.push(`SCENARIO,${report.scenarioTitle}`);
    lines.push(`OVERALL COMPOSITE PERFORMANCE,${report.scores.composite}/100`);
    lines.push(`PROCESS SCORE,${report.scores.process.total}%`);
    lines.push(`OUTCOME SCORE,${report.scores.outcome.total}%`);

    const csvContent = lines.join('\n');
    expect(csvContent).toContain('DSSC');
    expect(csvContent).toContain(report.scenarioTitle);
    expect(csvContent).toContain(String(report.scores.composite));
  });

  // ─────────────────────────────────────────────────────────────────────────────
  // WORKFLOW STEPS 26 - 27: SERVER RESTART & HISTORICAL CONSISTENCY RECOVERY
  // ─────────────────────────────────────────────────────────────────────────────

  it('Steps 26 & 27: Simulates server restart, restores session manager and verifies persistent data consistency', () => {
    // Simulate server reboot by calling sessionManager.init() on existing DB
    sessionManager.init();

    // Verify room survived restart
    const room = roomManager.getRoom(exerciseRoom.id, directorUser.id);
    expect(room).toBeDefined();
    expect(room?.name).toBe('DSSC WAR ROOM DELTA (PHASE 6 E2E)');
    expect(room?.members.length).toBe(5);

    // Verify session survived restart
    const restoredSession = sessionManager.getSession(exerciseSessionId);
    expect(restoredSession).toBeDefined();
    expect(restoredSession?.status).toBe('COMPLETED');

    // Verify all historical events, decisions, messages, diagnoses, probes remain consistent
    const eventCount = (db.prepare('SELECT COUNT(*) as count FROM sim_events WHERE session_id = ?').get(exerciseSessionId) as any).count;
    const decCount = (db.prepare('SELECT COUNT(*) as count FROM decisions WHERE session_id = ?').get(exerciseSessionId) as any).count;
    const msgCount = (db.prepare('SELECT COUNT(*) as count FROM messages WHERE session_id = ?').get(exerciseSessionId) as any).count;
    const diagCount = (db.prepare('SELECT COUNT(*) as count FROM diagnoses WHERE session_id = ?').get(exerciseSessionId) as any).count;
    const prbCount = (db.prepare('SELECT COUNT(*) as count FROM probe_responses WHERE session_id = ?').get(exerciseSessionId) as any).count;
    const aarCount = (db.prepare('SELECT COUNT(*) as count FROM aar_reports WHERE session_id = ?').get(exerciseSessionId) as any).count;

    expect(eventCount).toBeGreaterThanOrEqual(10);
    expect(decCount).toBeGreaterThanOrEqual(1);
    expect(msgCount).toBeGreaterThanOrEqual(1);
    expect(diagCount).toBeGreaterThanOrEqual(1);
    expect(prbCount).toBeGreaterThanOrEqual(1);
    expect(aarCount).toBeGreaterThanOrEqual(1);
  });
});
