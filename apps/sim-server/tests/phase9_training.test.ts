import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/app.js';
import { reopenDatabase, initDatabase, closeDatabase, db } from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { authService } from '../src/auth/service.js';
import { scenarioManager } from '../src/scenario_manager.js';
import { loginRateLimiter } from '../src/auth/crypto.js';

describe('Phase 9: Training Scenario Packs, Curriculum Versioning, Briefings, Assessment & History', () => {
  let tempRoot: string;
  let dbPath: string;
  let app: any;

  let directorToken: string;
  let adminToken: string;
  let hqToken: string;
  let landToken: string;
  let airToken: string;
  let observerToken: string;

  let createdCurriculumId: string;
  let pack1Id: string;
  let pack1RoomId: string;
  let pack1SessionId: string;
  let landAttemptId: string;
  let packCatalog: any[] = [];

  beforeAll(async () => {
    loginRateLimiter.clearAll();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ps26248-phase9-'));
    dbPath = path.join(tempRoot, 'phase9_training.db');
    reopenDatabase(dbPath);
    sessionManager.init();
    app = await createApp({ enableStatic: false });

    adminToken = authService.authenticateUser({ username: 'admin', password: 'dssc2026' })!.token;
    directorToken = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.token;
    hqToken = authService.authenticateUser({ username: 'hq_cmd', password: 'dssc2026' })!.token;
    landToken = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.token;
    airToken = authService.authenticateUser({ username: 'air_ctrl', password: 'dssc2026' })!.token;
    observerToken = authService.authenticateUser({ username: 'observer', password: 'dssc2026' })!.token;
  });

  afterAll(async () => {
    sessionManager.stopAllTimers();
    await app.close();
    closeDatabase();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  });

  it('1. Persists all 6 fictional scenario packs in SQLite and enforces staff/trainee view filtering', async () => {
    const resStaff = await app.inject({
      method: 'GET',
      url: '/api/training/exercises?packsOnly=true',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(resStaff.statusCode).toBe(200);
    const staffData = JSON.parse(resStaff.body);
    expect(staffData.exercises.length).toBe(6);

    const codes = staffData.exercises.map((e: any) => e.packCode).sort();
    expect(codes).toEqual(['PACK-01', 'PACK-02', 'PACK-03', 'PACK-04', 'PACK-05', 'PACK-06']);
    packCatalog = staffData.exercises;
    pack1Id = packCatalog.find((e: any) => e.packCode === 'PACK-01').scenarioId;
    expect(staffData.exercises[0].instructorGuidance.length).toBeGreaterThan(10);
    expect(staffData.exercises[0].timedInjectsSummary.length).toBeGreaterThanOrEqual(1);

    // Trainee requests packs -> instructor guidance & hidden inject details must be stripped
    const resTrainee = await app.inject({
      method: 'GET',
      url: '/api/training/exercises?packsOnly=true',
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(resTrainee.statusCode).toBe(200);
    const traineeData = JSON.parse(resTrainee.body);
    expect(traineeData.exercises.length).toBe(6);
    expect(traineeData.exercises[0].instructorGuidance).toContain('RESTRICTED');
    expect(traineeData.exercises[0].timedInjectsSummary).toEqual([]);
  });

  it('2. Supports Instructor Curriculum Builder: Draft, Publish immutable versions, Edit bumps version, Duplicate, Archive/Restore, Filter & RBAC', async () => {
    // Non-instructor cannot create, publish, preview or review
    const forbiddenCreate = await app.inject({
      method: 'POST',
      url: '/api/training/curriculums',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { title: 'Trainee Rogue Curriculum' },
    });
    expect(forbiddenCreate.statusCode).toBe(403);

    const p1 = packCatalog.find((e: any) => e.packCode === 'PACK-01')!;
    const p2 = packCatalog.find((e: any) => e.packCode === 'PACK-02')!;
    const p4 = packCatalog.find((e: any) => e.packCode === 'PACK-04')!;

    // Director creates draft curriculum with ordered packs
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/training/curriculums',
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        title: 'Course 79 Tactical Degraded C2 Progression',
        description: 'Three-part progression across degraded links, conflict reports, and fallback diagnosis.',
        domain: 'DEGRADED_COMMUNICATION',
        difficultyPreset: 'CONTESTED',
        expectedDurationMinutes: 75,
        intendedRoles: ['HQ_COMMANDER', 'LAND_COMMANDER', 'AIR_CONTROLLER'],
        prerequisites: ['Basic PACE doctrine'],
        preExerciseInstructions: 'Inspect PACE table before live execution.',
        postAssessmentQuestions: ['What PACE transition stabilized C2?', 'Which report exhibited conflict?'],
        exercises: [
          { orderIndex: 0, exerciseId: p1.id, scenarioId: p1.scenarioId, requiredPassPct: 65 },
          { orderIndex: 1, exerciseId: p2.id, scenarioId: p2.scenarioId, requiredPassPct: 70 },
        ],
      },
    });
    expect(createRes.statusCode).toBe(200);
    const created = JSON.parse(createRes.body).curriculum;
    expect(created.status).toBe('DRAFT');
    expect(created.currentVersion).toBe(1);
    createdCurriculumId = created.id;

    // Trainee cannot see unpublished draft curriculum
    const traineeListDraft = await app.inject({
      method: 'GET',
      url: `/api/training/curriculums/${createdCurriculumId}`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(traineeListDraft.statusCode).toBe(404);

    // Reorder exercises & add Pack 04 before publishing
    const updateDraftRes = await app.inject({
      method: 'PUT',
      url: `/api/training/curriculums/${createdCurriculumId}`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        exercises: [
          { orderIndex: 0, exerciseId: p2.id, scenarioId: p2.scenarioId, requiredPassPct: 70 },
          { orderIndex: 1, exerciseId: p1.id, scenarioId: p1.scenarioId, requiredPassPct: 65 },
          { orderIndex: 2, exerciseId: p4.id, scenarioId: p4.scenarioId, requiredPassPct: 65 },
        ],
      },
    });
    expect(updateDraftRes.statusCode).toBe(200);
    expect(JSON.parse(updateDraftRes.body).curriculum.exercises.length).toBe(3);

    // Publish v1
    const pubRes = await app.inject({
      method: 'POST',
      url: `/api/training/curriculums/${createdCurriculumId}/publish`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { changeNotes: 'Initial approved Course 79 release' },
    });
    expect(pubRes.statusCode).toBe(200);
    const pubData = JSON.parse(pubRes.body);
    expect(pubData.publishedVersion).toBe(1);
    expect(pubData.curriculum.status).toBe('PUBLISHED');

    // Direct mutation of published version is explicitly rejected (403)
    const mutateImmutable = await app.inject({
      method: 'PUT',
      url: `/api/training/curriculums/${createdCurriculumId}/versions/1`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { title: 'Tampered v1' },
    });
    expect(mutateImmutable.statusCode).toBe(403);

    // Editing published curriculum bumps working draft to v2 while v1 snapshot stays unchanged
    const bumpRes = await app.inject({
      method: 'PUT',
      url: `/api/training/curriculums/${createdCurriculumId}`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { title: 'Course 79 Tactical Degraded C2 Progression (v2 Draft)', expectedDurationMinutes: 90 },
    });
    expect(bumpRes.statusCode).toBe(200);
    const bumped = JSON.parse(bumpRes.body).curriculum;
    expect(bumped.currentVersion).toBe(2);
    expect(bumped.status).toBe('DRAFT');

    // Inspect immutable v1 snapshot -> still original title and 75 min
    const v1SnapRes = await app.inject({
      method: 'GET',
      url: `/api/training/curriculums/${createdCurriculumId}?version=1`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(v1SnapRes.statusCode).toBe(200);
    const v1Snap = JSON.parse(v1SnapRes.body).curriculum;
    expect(v1Snap.isImmutableSnapshot).toBe(true);
    expect(v1Snap.title).toBe('Course 79 Tactical Degraded C2 Progression');
    expect(v1Snap.expectedDurationMinutes).toBe(75);

    // Search, filter, duplicate, archive & restore
    const filterRes = await app.inject({
      method: 'GET',
      url: '/api/training/curriculums?search=Course%2079',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(JSON.parse(filterRes.body).curriculums.length).toBe(1);

    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/training/curriculums/${createdCurriculumId}/duplicate`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { newTitle: 'Duplicated Archive Candidate' },
    });
    const dupId = JSON.parse(dupRes.body).curriculum.id;

    const archRes = await app.inject({
      method: 'POST',
      url: `/api/training/curriculums/${dupId}/archive`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(JSON.parse(archRes.body).curriculum.status).toBe('ARCHIVED');

    // Archiving blocks publishing until restored
    const pubArch = await app.inject({
      method: 'POST',
      url: `/api/training/curriculums/${dupId}/publish`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {},
    });
    expect(pubArch.statusCode).toBe(400);

    const restoreRes = await app.inject({
      method: 'POST',
      url: `/api/training/curriculums/${dupId}/restore`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(JSON.parse(restoreRes.body).curriculum.status).toBe('DRAFT');
  });

  it('3. Delivers role-scoped pre-exercise briefings with strict cross-room isolation and ground-truth concealment', async () => {
    // Director provisions lobby room linked to published curriculum + PACK-01
    const roomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        name: 'Course 79 Cohort A - Grey Signal',
        scenarioId: pack1Id,
        participantLimit: 6,
        curriculumId: createdCurriculumId,
        curriculumVersion: 1,
        exerciseId: 'ex-pack-01',
      },
    });
    expect(roomRes.statusCode).toBe(200);
    const room = JSON.parse(roomRes.body).room;
    pack1RoomId = room.id;

    // Land Commander & HQ Commander join room
    const joinHq = await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${hqToken}` },
      payload: { joinCode: room.joinCode },
    });
    expect(joinHq.statusCode).toBe(200);

    const joinLand = await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { joinCode: room.joinCode },
    });
    expect(joinLand.statusCode).toBe(200);

    // Land Commander receives strictly role-restricted briefing (no instructorGuidance or timedInjectsSummary)
    const landBriefRes = await app.inject({
      method: 'GET',
      url: `/api/training/briefing/pack-01?roomId=${pack1RoomId}`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(landBriefRes.statusCode).toBe(200);
    const landBrief = JSON.parse(landBriefRes.body).briefing;
    expect(landBrief.assignedRole).toBe('LAND_COMMANDER');
    expect(landBrief.briefingScope).toBe('ROLE_RESTRICTED:LAND_COMMANDER');
    expect(landBrief.instructorGuidance).toBeUndefined();
    expect(landBrief.timedInjectsSummary).toBeUndefined();
    expect(landBrief.allRoleBriefings).toBeUndefined();
    expect(landBrief.briefing.commsProcedures).toContain('Primary:');
    expect(landBrief.briefing.commsProcedures).toContain('Alternate:');

    // Non-member Air Controller is blocked (403) from cross-room briefing access
    const outsiderBriefRes = await app.inject({
      method: 'GET',
      url: `/api/training/briefing/pack-01?roomId=${pack1RoomId}`,
      headers: { authorization: `Bearer ${airToken}` },
    });
    expect(outsiderBriefRes.statusCode).toBe(403);
  });

  it('4. Executes exercise session, links completion to AAR, evaluates observable objectives with real evidence, and prevents fake scores', async () => {
    // Ready up members & launch exercise
    await app.inject({
      method: 'POST',
      url: `/api/rooms/${pack1RoomId}/ready`,
      headers: { authorization: `Bearer ${hqToken}` },
      payload: { isReady: true },
    });
    await app.inject({
      method: 'POST',
      url: `/api/rooms/${pack1RoomId}/ready`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: { isReady: true },
    });

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${pack1RoomId}/start`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(startRes.statusCode).toBe(200);
    const startData = JSON.parse(startRes.body);
    pack1SessionId = startData.sessionId;

    // Step past primary disruption tick (tick 14+)
    const sess = sessionManager.getSession(pack1SessionId)!;
    for (let t = 0; t < 18; t++) {
      sessionManager.stepSession(pack1SessionId);
    }
    expect(sess.engine.getCurrentTick()).toBeGreaterThanOrEqual(18);

    // Land Commander performs genuine observable actions:
    // A. PACE fallback communications across roles
    const msg1 = await app.inject({
      method: 'POST',
      url: `/api/messages/${pack1SessionId}/send`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        toRole: 'HQ_COMMANDER',
        paceTier: 'ALTERNATE',
        content: 'UNCONFIRMED report from forward recon; HF primary degraded, reporting estimated position via SATCOM Alternate.',
      },
    });
    expect(msg1.statusCode).toBe(200);

    const msg2 = await app.inject({
      method: 'POST',
      url: `/api/messages/${pack1SessionId}/send`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        toRole: 'AIR_CONTROLLER',
        paceTier: 'CONTINGENCY',
        content: 'Assumed corridor clearance pending radar verification; telemetry confidence 0.60.',
      },
    });
    expect(msg2.statusCode).toBe(200);

    // B. Two documented decisions with rationale & calibrated confidence
    const dec1 = await app.inject({
      method: 'POST',
      url: `/api/decisions/${pack1SessionId}`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        role: 'LAND_COMMANDER',
        decisionType: 'REASSIGN_COMMS',
        targetEntityId: 'p1-land',
        parameters: { paceTier: 'ALTERNATE' },
        rationale: 'Primary VHF trunk stalled at 9s latency; shifting forward battalion net to SATCOM Alternate.',
        confidence: 0.72,
        assessedInfoQuality: 0.65,
      },
    });
    expect(dec1.statusCode).toBe(200);

    const dec2 = await app.inject({
      method: 'POST',
      url: `/api/decisions/${pack1SessionId}`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        role: 'LAND_COMMANDER',
        decisionType: 'REPOSITION',
        targetEntityId: 'p1-land',
        parameters: { x: 24, y: 20 },
        rationale: 'Advancing armored element to ridge line after confirming stale sensor age < 60 ticks and avoiding EW blackout.',
        confidence: 0.78,
        assessedInfoQuality: 0.74,
      },
    });
    expect(dec2.statusCode).toBe(200);

    // C. Comm outage diagnosis
    const diagRes = await app.inject({
      method: 'POST',
      url: `/api/diagnoses/${pack1SessionId}`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        role: 'LAND_COMMANDER',
        suspectedCause: 'EW_JAMMING',
        affectedSystems: ['p1-link-vhf'],
        evidenceText: 'VHF latency spike and high packet drop coinciding with Red EW emission.',
        remediationAttempted: 'Switched reporting traffic to SATCOM Alternate.',
      },
    });
    expect(diagRes.statusCode).toBe(200);

    // D. Record SAGAT probe response via authenticated HTTP endpoint
    const probeRes = await app.inject({
      method: 'POST',
      url: `/api/probes/${pack1SessionId}/respond`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        probeId: 'p1-prb-1',
        question: 'Confirm status of primary VHF net and hostile jammer sector.',
        level: 2,
        responseText: 'VHF jammed (1 link degraded); traffic routed over SATCOM alternate; hostile picket sector east.',
        responseTimeMs: 3200,
      },
    });
    expect(probeRes.statusCode).toBe(200);

    // Complete session -> persists AAR + Training Attempts + Objective Evaluations
    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${pack1SessionId}/complete`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(completeRes.statusCode).toBe(200);
    expect(JSON.parse(completeRes.body).status).toBe('COMPLETED');

    // Fetch Assessment as Land Commander (only own attempt visible)
    const assessLandRes = await app.inject({
      method: 'GET',
      url: `/api/training/assessment/${pack1SessionId}`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(assessLandRes.statusCode).toBe(200);
    const assessLand = JSON.parse(assessLandRes.body).assessment;
    expect(assessLand.aarReportId).toBe(`aar-${pack1SessionId}`);
    expect(assessLand.debriefingQuestions).toEqual([]); // staff-only stripped for trainee
    expect(assessLand.attempts.length).toBe(1);

    const landAtt = assessLand.attempts[0];
    landAttemptId = landAtt.id;
    expect(landAtt.role).toBe('LAND_COMMANDER');
    expect(landAtt.overallScore).not.toBeNull();
    expect(landAtt.objectiveEvaluations.length).toBeGreaterThanOrEqual(3);

    // Every achieved objective must attach actual observable evidence items
    const paceEval = landAtt.objectiveEvaluations.find((o: any) => o.category === 'SELECT_PACE_FALLBACK');
    expect(paceEval).toBeDefined();
    expect(paceEval.status).toBe('ACHIEVED');
    expect(paceEval.evidence.length).toBeGreaterThanOrEqual(1);

    const rationaleEval = landAtt.objectiveEvaluations.find((o: any) => o.category === 'RECORD_DECISION_RATIONALE');
    expect(rationaleEval?.status).toBe('ACHIEVED');

    // Outsider Observer blocked (403) before joining room; after joining room receives redacted assessment
    const obsOutsider = await app.inject({
      method: 'GET',
      url: `/api/training/assessment/${pack1SessionId}`,
      headers: { authorization: `Bearer ${observerToken}` },
    });
    expect(obsOutsider.statusCode).toBe(403);

    const roomRow = db.prepare('SELECT join_code FROM rooms WHERE id = ?').get(pack1RoomId) as { join_code: string };
    await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${observerToken}` },
      payload: { joinCode: roomRow.join_code },
    });
    const obsAssess = await app.inject({
      method: 'GET',
      url: `/api/training/assessment/${pack1SessionId}`,
      headers: { authorization: `Bearer ${observerToken}` },
    });
    expect(obsAssess.statusCode).toBe(200);
    const obsBody = JSON.parse(obsAssess.body).assessment;
    expect(obsBody.attempts[0].objectiveEvaluations).toEqual([]);

    // Verify HQ Commander (who did zero messages/decisions) does NOT get fabricated high scores
    const hqAssess = await app.inject({
      method: 'GET',
      url: `/api/training/assessment/${pack1SessionId}`,
      headers: { authorization: `Bearer ${hqToken}` },
    });
    const hqAtt = JSON.parse(hqAssess.body).assessment.attempts[0];
    expect(hqAtt.objectivesMetCount).toBe(0);
    const hqRationales = hqAtt.objectiveEvaluations.find((o: any) => o.category === 'RECORD_DECISION_RATIONALE');
    expect(['NOT_MET', 'INSUFFICIENT_EVIDENCE']).toContain(hqRationales.status);
  });

  it('5. Enforces RBAC on instructor readiness reviews and trainee ownership on participant reflections', async () => {
    // Trainee blocked from submitting instructor readiness review
    const rogueReview = await app.inject({
      method: 'PUT',
      url: `/api/training/attempts/${landAttemptId}/review`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: { feedback: 'Self-approved pass', readinessStatus: 'QUALIFIED' },
    });
    expect(rogueReview.statusCode).toBe(403);

    // Director submits official readiness review + feedback
    const instReview = await app.inject({
      method: 'PUT',
      url: `/api/training/attempts/${landAttemptId}/review`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        feedback: 'Effective transition to SATCOM Alternate and thorough written rationale under VHF jamming.',
        readinessStatus: 'QUALIFIED_WITH_NOTES',
      },
    });
    expect(instReview.statusCode).toBe(200);
    expect(JSON.parse(instReview.body).review.readinessStatus).toBe('QUALIFIED_WITH_NOTES');

    // HQ user blocked from modifying Land Commander's reflection (403)
    const crossRef = await app.inject({
      method: 'PUT',
      url: `/api/training/attempts/${landAttemptId}/reflection`,
      headers: { authorization: `Bearer ${hqToken}` },
      payload: { reflections: { 'q-1': 'Injected reflection' } },
    });
    expect(crossRef.statusCode).toBe(403);

    // Land Commander submits own post-exercise reflection
    const ownRef = await app.inject({
      method: 'PUT',
      url: `/api/training/attempts/${landAttemptId}/reflection`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        reflections: {
          'q-1': 'Latency spikes and dropped acks alerted us to switch VHF to SATCOM Alternate at T+18.',
          'q-2': 'Distinguishing estimated vs confirmed track timestamps prevented premature engagement.',
        },
      },
    });
    expect(ownRef.statusCode).toBe(200);
    expect(JSON.parse(ownRef.body).reflections['q-1']).toContain('SATCOM Alternate');
  });

  it('6. Persists training history across server restart and warns when comparing incompatible scenario versions', async () => {
    // Simulate server restart against the same persistent SQLite DB file
    sessionManager.stopAllTimers();
    await app.close();
    closeDatabase();

    reopenDatabase(dbPath);
    sessionManager.init();
    app = await createApp({ enableStatic: false });

    const newLandToken = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.token;
    const newDirToken = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.token;
    directorToken = newDirToken;
    landToken = newLandToken;
    adminToken = authService.authenticateUser({ username: 'admin', password: 'dssc2026' })!.token;

    // Verify training history & instructor review survived restart cleanly
    const histRes = await app.inject({
      method: 'GET',
      url: '/api/training/history',
      headers: { authorization: `Bearer ${newLandToken}` },
    });
    expect(histRes.statusCode).toBe(200);
    const hist = JSON.parse(histRes.body).history;
    expect(hist.completedExercisesCount).toBeGreaterThanOrEqual(1);
    expect(hist.attempts.length).toBeGreaterThanOrEqual(1);
    expect(hist.attempts[0].instructorReview?.readinessStatus).toBe('QUALIFIED_WITH_NOTES');
    expect(hist.curriculumProgress.some((cp: any) => cp.curriculumId === createdCurriculumId && cp.completedCount >= 1)).toBe(true);

    // Check immutable published curriculum version also survived restart intact
    const postRestartCurr = await app.inject({
      method: 'GET',
      url: `/api/training/curriculums/${createdCurriculumId}?version=1`,
      headers: { authorization: `Bearer ${newLandToken}` },
    });
    expect(postRestartCurr.statusCode).toBe(200);
    expect(JSON.parse(postRestartCurr.body).curriculum.exercises.length).toBe(3);

    // Clone & modify Pack-01 scenario to create a second attempt on a different scenario version/hash
    const basePackScenario = scenarioManager.getScenario('22222222-0001-0001-0001-000000000001')!;
    const adminUser = {
      id: 'usr-admin',
      username: 'admin',
      displayName: 'Admin',
      rank: 'Col',
      systemRole: 'ADMIN',
      defaultRole: 'WHITE_CELL_DIRECTOR',
    } as any;
    const modScenario = scenarioManager.updateScenario(pack1Id, adminUser, {
      ...basePackScenario,
      maxDurationTicks: basePackScenario.maxDurationTicks + 40,
    });
    const pubV2 = scenarioManager.publishScenario(modScenario.id, adminUser, 'Updated v2 horizon');
    expect(pubV2.publishedVersion).toBeGreaterThan(basePackScenario.version);

    const r2Res = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${newDirToken}` },
      payload: {
        name: 'Post-Modification Attempt 2',
        scenarioId: modScenario.id,
        participantLimit: 4,
        exerciseId: 'ex-pack-01',
      },
    });
    const r2 = JSON.parse(r2Res.body).room;
    await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${newLandToken}` },
      payload: { joinCode: r2.joinCode },
    });
    await app.inject({
      method: 'POST',
      url: `/api/rooms/${r2.id}/ready`,
      headers: { authorization: `Bearer ${newLandToken}` },
      payload: { isReady: true },
    });
    const s2Start = await app.inject({
      method: 'POST',
      url: `/api/rooms/${r2.id}/start`,
      headers: { authorization: `Bearer ${newDirToken}` },
    });
    const s2Id = JSON.parse(s2Start.body).sessionId;
    for (let t = 0; t < 10; t++) sessionManager.stepSession(s2Id);
    sessionManager.completeSession(s2Id);

    const histAfterRes = await app.inject({
      method: 'GET',
      url: '/api/training/history',
      headers: { authorization: `Bearer ${newLandToken}` },
    });
    const attempts = JSON.parse(histAfterRes.body).history.attempts;
    expect(attempts.length).toBeGreaterThanOrEqual(2);

    const attNew = attempts.find((a: any) => a.sessionId === s2Id)!;
    const attOld = attempts.find((a: any) => a.id === landAttemptId)!;

    // Compare attempts across modified scenario versions -> must warn incompatibility!
    const cmpRes = await app.inject({
      method: 'GET',
      url: `/api/training/history/compare?attemptA=${attOld.id}&attemptB=${attNew.id}`,
      headers: { authorization: `Bearer ${newDirToken}` },
    });
    expect(cmpRes.statusCode).toBe(200);
    const cmp = JSON.parse(cmpRes.body).comparison;
    expect(cmp.compatibleForDirectComparison).toBe(false);
    expect(cmp.compatibilityWarning).toContain('WARNING');
    expect(cmp.differences.length).toBeGreaterThanOrEqual(1);
  });

  it('7. Runs disposable scenario validation & preview with ZERO database mutations, plus scenario export/import round-trip', async () => {
    const countSessionsBefore = (db.prepare('SELECT COUNT(*) as c FROM sessions').get() as { c: number }).c;
    const countEventsBefore = (db.prepare('SELECT COUNT(*) as c FROM sim_events').get() as { c: number }).c;
    const countAttemptsBefore = (db.prepare('SELECT COUNT(*) as c FROM training_attempts').get() as { c: number }).c;
    const countAarBefore = (db.prepare('SELECT COUNT(*) as c FROM aar_reports').get() as { c: number }).c;

    // Valid Pack-06 Compound Degradation preview sandbox
    const previewRes = await app.inject({
      method: 'POST',
      url: '/api/training/preview',
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { exerciseId: 'pack-06', ticks: 35, seed: 'preview-seed-999' },
    });
    expect(previewRes.statusCode).toBe(200);
    const previewBody = JSON.parse(previewRes.body);
    expect(previewBody.valid).toBe(true);
    expect(previewBody.playable).toBe(true);
    expect(previewBody.zeroProductionWrites).toBe(true);
    expect(previewBody.preview.ticksExecuted).toBe(35);
    expect(previewBody.preview.triggeredInjects.length).toBeGreaterThanOrEqual(1);

    // Production DB counts must be strictly identical (0 side effects)
    expect((db.prepare('SELECT COUNT(*) as c FROM sessions').get() as { c: number }).c).toBe(countSessionsBefore);
    expect((db.prepare('SELECT COUNT(*) as c FROM sim_events').get() as { c: number }).c).toBe(countEventsBefore);
    expect((db.prepare('SELECT COUNT(*) as c FROM training_attempts').get() as { c: number }).c).toBe(countAttemptsBefore);
    expect((db.prepare('SELECT COUNT(*) as c FROM aar_reports').get() as { c: number }).c).toBe(countAarBefore);

    // Invalid scenario validation catches broken objective bounds & missing comm references
    const badScenario = JSON.parse(JSON.stringify(scenarioManager.getScenario('22222222-0001-0001-0001-000000000001')));
    badScenario.objectives[0].position = { x: 9999, y: 9999 };
    badScenario.commNodes[0].entityId = 'non-existent-entity';
    const invalidPreviewRes = await app.inject({
      method: 'POST',
      url: '/api/training/preview',
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { scenario: badScenario },
    });
    expect(invalidPreviewRes.statusCode).toBe(200);
    const invalidPreview = JSON.parse(invalidPreviewRes.body);
    expect(invalidPreview.valid).toBe(false);
    expect(invalidPreview.errors.length).toBeGreaterThanOrEqual(2);

    // Export -> Import scenario round-trip using Pack-02 scenario
    const p2ScenarioId = packCatalog.find((e: any) => e.packCode === 'PACK-02').scenarioId;
    const exportRes = await app.inject({
      method: 'GET',
      url: `/api/scenarios/${p2ScenarioId}/export`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(exportRes.statusCode).toBe(200);
    const exportedJson = exportRes.body;

    const importRes = await app.inject({
      method: 'POST',
      url: '/api/scenarios/import',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { scenarioJson: exportedJson },
    });
    expect(importRes.statusCode).toBe(200);
    const importedScn = JSON.parse(importRes.body).scenario;
    expect(importedScn.name.toUpperCase()).toContain('MIRAGE LEDGER');
    expect(importedScn.isBuiltIn).toBe(false);
  });
});
