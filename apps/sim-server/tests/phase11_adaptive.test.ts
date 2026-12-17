import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/app.js';
import { reopenDatabase, closeDatabase, db, getSchemaVersion } from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { adaptiveManager } from '../src/adaptive_manager.js';
import { authService } from '../src/auth/service.js';
import { loginRateLimiter } from '../src/auth/crypto.js';

describe('Phase 11: Adaptive Simulation Intelligence, Instructor Oversight, Replay Reconstruction, AAR & Persistence', () => {
  let tempRoot: string;
  let dbPath: string;
  let app: any;

  let directorToken: string;
  let hqToken: string;
  let landToken: string;
  let airToken: string;
  let observerToken: string;

  let roomId: string;
  let sessionId: string;
  let scenarioId: string;
  let baselineVersionJson: string;
  let baselineLossRate: number;

  let t1StepDownProposedAt: number;
  let t2ChallengeApprovedAt: number;
  let t3ResetAt: number;

  beforeAll(async () => {
    loginRateLimiter.clearAll();
    process.env.AI_ENABLED = 'false';
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ps26248-phase11-'));
    dbPath = path.join(tempRoot, 'phase11_adaptive.db');
    reopenDatabase(dbPath);
    sessionManager.init();
    adaptiveManager.registerSessionHooks();
    app = await createApp({ enableStatic: false });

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

  it('1. Migrates SQLite to Schema v6+, operates completely with AI disabled, and enforces strict RBAC & cross-room isolation', async () => {
    expect(getSchemaVersion()).toBeGreaterThanOrEqual(6);

    const healthRes = await app.inject({ method: 'GET', url: '/health' });
    expect(healthRes.statusCode).toBe(200);
    expect(JSON.parse(healthRes.body).aiEnabled).toBe(false);

    const polRes = await app.inject({
      method: 'GET',
      url: '/api/adaptive/policies',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(polRes.statusCode).toBe(200);
    const polJson = JSON.parse(polRes.body);
    expect(polJson.aiEnabled).toBe(false);
    expect(Object.keys(polJson.difficultyLevels).sort()).toEqual([
      'ADVANCED',
      'BEGINNER',
      'EXPERT',
      'INTERMEDIATE',
    ]);
    expect(polJson.policyVersions.map((p: any) => p.mode).sort()).toEqual([
      'CHALLENGE',
      'STANDARD',
      'SUPPORTIVE',
    ]);

    // Locate PACK-02 (Contradiction / Conflicting Info: CONTESTED -> baseline INTERMEDIATE)
    const packsRes = await app.inject({
      method: 'GET',
      url: '/api/training/exercises?packsOnly=true',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const pack2 = JSON.parse(packsRes.body).exercises.find((e: any) => e.packCode === 'PACK-02');
    scenarioId = pack2.scenarioId;

    const verRow = db
      .prepare('SELECT scenario_json FROM scenario_versions WHERE scenario_id = ? ORDER BY version DESC LIMIT 1')
      .get(scenarioId) as { scenario_json: string };
    baselineVersionJson = verRow.scenario_json;
    baselineLossRate = JSON.parse(baselineVersionJson).degradationProfile.dropout.lossRate;

    // Create multiplayer room for HQ + Land + Observer (Air stays OUTSIDER)
    const createRoomRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        name: 'Phase 11 Adaptive Coherence Room',
        scenarioId,
        participantLimit: 6,
        exerciseId: pack2.id,
      },
    });
    expect(createRoomRes.statusCode).toBe(200);
    const room = JSON.parse(createRoomRes.body).room;
    roomId = room.id;

    for (const tok of [hqToken, landToken, observerToken]) {
      await app.inject({
        method: 'POST',
        url: '/api/rooms/join',
        headers: { authorization: `Bearer ${tok}` },
        payload: { joinCode: room.joinCode },
      });
      await app.inject({
        method: 'POST',
        url: `/api/rooms/${roomId}/ready`,
        headers: { authorization: `Bearer ${tok}` },
        payload: { isReady: true },
      });
    }

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${roomId}/start`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(startRes.statusCode).toBe(200);
    sessionId = JSON.parse(startRes.body).sessionId;

    // Outsider Air Controller CANNOT access room's adaptive state or feedback (403)
    const outsiderRes = await app.inject({
      method: 'GET',
      url: `/api/adaptive/${sessionId}`,
      headers: { authorization: `Bearer ${airToken}` },
    });
    expect(outsiderRes.statusCode).toBe(403);

    const outsiderFbRes = await app.inject({
      method: 'GET',
      url: `/api/adaptive/${sessionId}/feedback`,
      headers: { authorization: `Bearer ${airToken}` },
    });
    expect(outsiderFbRes.statusCode).toBe(403);

    // Trainees & Observers are blocked (403) from instructor oversight mutations
    for (const badTok of [landToken, observerToken]) {
      const cfgForbidden = await app.inject({
        method: 'PUT',
        url: `/api/adaptive/${sessionId}/config`,
        headers: { authorization: `Bearer ${badTok}` },
        payload: { enabled: true, policyMode: 'CHALLENGE' },
      });
      expect(cfgForbidden.statusCode).toBe(403);

      const ovrForbidden = await app.inject({
        method: 'POST',
        url: `/api/adaptive/${sessionId}/override`,
        headers: { authorization: `Bearer ${badTok}` },
        payload: { targetLevel: 'EXPERT' },
      });
      expect(ovrForbidden.statusCode).toBe(403);
    }
  });

  it('2. Evaluates Supportive Mode from real persisted telemetry, proposes step-down, rejects cleanly without mutating live difficulty', async () => {
    // Advance simulation safely to tick 15
    const s = sessionManager.getSession(sessionId)!;
    for (let i = 0; i < 15; i++) sessionManager.stepSession(sessionId);

    // Default adaptive state is disabled / conservative STANDARD baseline
    const initViewRes = await app.inject({
      method: 'GET',
      url: `/api/adaptive/${sessionId}`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(initViewRes.statusCode).toBe(200);
    const initView = JSON.parse(initViewRes.body);
    expect(initView.config.enabled).toBe(false);
    expect(initView.config.currentLevel).toBe('INTERMEDIATE');

    // Submit real slow / miscalibrated decisions + slow SAGAT response -> corroborating struggle telemetry
    await app.inject({
      method: 'POST',
      url: `/api/decisions/${sessionId}`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        role: 'LAND_COMMANDER',
        decisionType: 'ENGAGE',
        targetEntityId: 'p2-red-1',
        parameters: {},
        rationale: 'Reacting to unconfirmed sensor input rapidly.',
        confidence: 0.95,
        assessedInfoQuality: 0.35, // large calibration gap (0.60 >= 0.25)
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/decisions/${sessionId}`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        role: 'LAND_COMMANDER',
        decisionType: 'MOVE',
        targetEntityId: 'p2-land',
        parameters: { x: 20, y: 18 },
        rationale: 'Advancing without verifying comms interference.',
        confidence: 0.9,
        assessedInfoQuality: 0.4, // gap 0.50
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/probes/${sessionId}/respond`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        probeId: 'p2-prb-struggle',
        question: 'Identify active contradiction or threat location.',
        level: 2,
        responseText: 'Unsure.',
        responseTimeMs: 52000, // 52s latency >= 45s struggle threshold
      },
    });

    // Enable SUPPORTIVE mode
    const cfgRes = await app.inject({
      method: 'PUT',
      url: `/api/adaptive/${sessionId}/config`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        enabled: true,
        policyMode: 'SUPPORTIVE',
        minDifficulty: 'BEGINNER',
        maxDifficulty: 'EXPERT',
      },
    });
    expect(cfgRes.statusCode).toBe(200);

    // Trigger evaluation -> proposes INTERMEDIATE -> BEGINNER + validated inject recommendation
    const evalRes = await app.inject({
      method: 'POST',
      url: `/api/adaptive/${sessionId}/evaluate`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { forceBypassCooldown: true },
    });
    expect(evalRes.statusCode).toBe(200);
    const evalJson = JSON.parse(evalRes.body);
    expect(evalJson.proposal).not.toBeNull();
    expect(evalJson.proposal.actionType).toBe('STEP_DOWN_SUPPORT');
    expect(evalJson.proposal.previousLevel).toBe('INTERMEDIATE');
    expect(evalJson.proposal.proposedLevel).toBe('BEGINNER');
    expect(evalJson.proposal.approvalStatus).toBe('PENDING');
    expect(evalJson.proposal.triggeringEvidence.length).toBeGreaterThanOrEqual(2);
    expect(evalJson.proposal.reason).toContain('Supportive rule triggered');
    expect(evalJson.guidanceHints.length).toBeGreaterThanOrEqual(1);
    t1StepDownProposedAt = evalJson.proposal.tick;

    // Trainee MUST NOT see pending instructor proposals or pending inject recommendations!
    const traineeViewRes = await app.inject({
      method: 'GET',
      url: `/api/adaptive/${sessionId}`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(traineeViewRes.statusCode).toBe(200);
    const traineeView = JSON.parse(traineeViewRes.body);
    expect(traineeView.pendingProposals).toEqual([]);
    expect(traineeView.injectRecommendations).toEqual([]);
    expect(traineeView.guidanceHints.length).toBeGreaterThanOrEqual(1);

    // Reject the proposal -> difficulty stays INTERMEDIATE and audit records REJECTED
    const rejRes = await app.inject({
      method: 'POST',
      url: `/api/adaptive/${sessionId}/proposals/${evalJson.proposal.id}/review`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { decision: 'REJECT', notes: 'Wait for additional corroborating diagnosis first.' },
    });
    expect(rejRes.statusCode).toBe(200);
    const rejData = JSON.parse(rejRes.body);
    expect(rejData.event.approvalStatus).toBe('REJECTED');
    expect(rejData.config.currentLevel).toBe('INTERMEDIATE');
    expect(s.engine.getAdaptiveState().level).toBe('INTERMEDIATE');

    // Approve validated inject recommendation if one was suggested
    const dashAfterRej = JSON.parse(
      (await app.inject({
        method: 'GET',
        url: `/api/adaptive/${sessionId}`,
        headers: { authorization: `Bearer ${directorToken}` },
      })).body
    );
    if (dashAfterRej.injectRecommendations?.length > 0) {
      const rec = dashAfterRej.injectRecommendations[0];
      expect(rec.validationChecks).toEqual({
        noDuplicateInject: true,
        validTiming: true,
        authorizedContent: true,
        withinScenarioBounds: true,
      });
      const recApprove = await app.inject({
        method: 'POST',
        url: `/api/adaptive/${sessionId}/recommendations/${rec.id}/review`,
        headers: { authorization: `Bearer ${directorToken}` },
        payload: { decision: 'APPROVE' },
      });
      expect(recApprove.statusCode).toBe(200);
      expect(JSON.parse(recApprove.body).recommendation.approvalStatus).toBe('APPLIED');
    }
  });

  it('3. Applies Challenge transition upon Instructor Approval, enforces Freeze/Override/Reset bounds, and keeps scenario versions immutable', async () => {
    const s = sessionManager.getSession(sessionId)!;
    // Step forward cleanly past tick 35 & establish active EW jamming condition + strong multi-domain performance evidence
    for (let i = 0; i < 20; i++) sessionManager.stepSession(sessionId);

    await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/inject`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        id: 'inj-p11-ew',
        type: 'EW_JAMMING',
        description: 'Hostile VHF jamming inject preceding accurate trainee diagnosis.',
        parameters: { targetMedium: 'RF_VHF', durationTicks: 20, lossRate: 0.7 },
      },
    });

    // Cross-role coordination messages + accurate diagnosis + fast SAGAT
    await app.inject({
      method: 'POST',
      url: `/api/messages/${sessionId}/send`,
      headers: { authorization: `Bearer ${hqToken}` },
      payload: {
        toRole: 'LAND_COMMANDER',
        paceTier: 'ALTERNATE',
        content: 'HQ SITREP via HF Alternate: verify sector contact before engaging.',
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/messages/${sessionId}/send`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        toRole: 'HQ_COMMANDER',
        paceTier: 'CONTINGENCY',
        content: 'Confirmed conflicting radar track; switching to contingency verification.',
      },
    });
    await app.inject({
      method: 'POST',
      url: `/api/diagnoses/${sessionId}`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        role: 'LAND_COMMANDER',
        suspectedCause: 'EW_JAMMING',
        affectedSystems: ['p2-link-vhf'],
        evidenceText: 'High garble & packet drops consistent with active jamming.',
        remediationAttempted: 'PACE failover completed.',
      },
    });

    // Step simulation cleanly so pending radio messages finish delivery (unresolvedDecisionsCount -> 0)
    for (let i = 0; i < 8; i++) sessionManager.stepSession(sessionId);

    // Enable CHALLENGE mode cleanly & update thresholds conservatively so competence cleanly fires without struggle
    const chCfgRes = await app.inject({
      method: 'PUT',
      url: `/api/adaptive/${sessionId}/config`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        enabled: true,
        policyMode: 'CHALLENGE',
        minDifficulty: 'BEGINNER',
        maxDifficulty: 'EXPERT',
        thresholds: {
          struggleDecisionLatencyMs: 60000,
          struggleCalibrationGapMin: 0.75, // previous sample avg is <=0.55 so no struggle flag blocks Challenge test
          struggleSAGATMax: 0.1,
          competenceDecisionLatencyMaxMs: 60000,
          competenceDiagnosisAccuracyMin: 0.7,
          competenceCoordinationMin: 2,
          competenceMinSignals: 2,
        },
      },
    });
    expect(chCfgRes.statusCode).toBe(200);

    const chEvalRes = await app.inject({
      method: 'POST',
      url: `/api/adaptive/${sessionId}/evaluate`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { forceBypassCooldown: true },
    });
    expect(chEvalRes.statusCode).toBe(200);
    const chEval = JSON.parse(chEvalRes.body);
    expect(chEval.proposal, `skippedReason=${chEval.skippedReason} struggle=${JSON.stringify(chEval.struggleSignals)} competence=${JSON.stringify(chEval.competenceSignals)} metrics=${JSON.stringify(chEval.metrics)}`).not.toBeNull();
    expect(chEval.proposal.actionType).toBe('STEP_UP_CHALLENGE');
    expect(chEval.proposal.proposedLevel).toBe('ADVANCED');

    // Approve Challenge transition
    const appRes = await app.inject({
      method: 'POST',
      url: `/api/adaptive/${sessionId}/proposals/${chEval.proposal.id}/review`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { decision: 'APPROVE', notes: 'Squadron ready for higher-load contested tier.' },
    });
    expect(appRes.statusCode).toBe(200);
    const appJson = JSON.parse(appRes.body);
    expect(appJson.config.currentLevel).toBe('ADVANCED');
    expect(s.engine.getAdaptiveState().level).toBe('ADVANCED');
    expect(s.engine.getScenario().degradationProfile.dropout.lossRate).toBe(0.35);
    t2ChallengeApprovedAt = appJson.event.tick;

    // Verify published base scenario in DB was NOT mutated!
    const verAfter = db
      .prepare('SELECT scenario_json FROM scenario_versions WHERE scenario_id = ? ORDER BY version DESC LIMIT 1')
      .get(scenarioId) as { scenario_json: string };
    expect(verAfter.scenario_json).toBe(baselineVersionJson);
    expect(JSON.parse(verAfter.scenario_json).degradationProfile.dropout.lossRate).toBe(baselineLossRate);

    // Step forward 10 ticks under ADVANCED
    for (let i = 0; i < 10; i++) sessionManager.stepSession(sessionId);

    // Test Freeze -> blocks any evaluation proposals
    const freezeRes = await app.inject({
      method: 'POST',
      url: `/api/adaptive/${sessionId}/freeze`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { frozen: true, reason: 'Freeze prior to capstone SAGAT check' },
    });
    expect(freezeRes.statusCode).toBe(200);
    expect(JSON.parse(freezeRes.body).config.frozen).toBe(true);

    const evalFrozen = JSON.parse(
      (await app.inject({
        method: 'POST',
        url: `/api/adaptive/${sessionId}/evaluate`,
        headers: { authorization: `Bearer ${directorToken}` },
        payload: { forceBypassCooldown: true },
      })).body
    );
    expect(evalFrozen.skippedReason).toBe('DIFFICULTY_FROZEN');

    // Boundary validation: tightening maxDifficulty to INTERMEDIATE rejects manual override to EXPERT (400)
    await app.inject({
      method: 'PUT',
      url: `/api/adaptive/${sessionId}/config`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { maxDifficulty: 'ADVANCED' },
    });
    const outOfBoundsOverride = await app.inject({
      method: 'POST',
      url: `/api/adaptive/${sessionId}/override`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { targetLevel: 'EXPERT' },
    });
    expect(outOfBoundsOverride.statusCode).toBe(400);

    // Step forward 5 ticks, then Reset to Scenario Baseline cleanly
    for (let i = 0; i < 5; i++) sessionManager.stepSession(sessionId);
    const resetRes = await app.inject({
      method: 'POST',
      url: `/api/adaptive/${sessionId}/reset`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { reason: 'Return to published scenario baseline before exercise close' },
    });
    expect(resetRes.statusCode).toBe(200);
    const resetJson = JSON.parse(resetRes.body);
    expect(resetJson.config.currentLevel).toBe('INTERMEDIATE');
    expect(resetJson.config.frozen).toBe(false);
    expect(s.engine.getScenario().degradationProfile.dropout.lossRate).toBeCloseTo(baselineLossRate, 3);
    t3ResetAt = resetJson.event.tick;
  });

  it('4. Reconstructs historical difficulty across replay ticks, embeds adaptation history + personalized feedback in AAR, and survives restart', async () => {
    // Complete exercise cleanly
    const completeRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/complete`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(completeRes.statusCode).toBe(200);

    // 1. Verify Replay Reconstruction at 3 historical timestamps:
    // A. Before Challenge transition (tick = 10 -> INTERMEDIATE)
    const rBefore = JSON.parse(
      (await app.inject({
        method: 'GET',
        url: `/api/replay/${sessionId}/state?tick=10&role=LAND_COMMANDER`,
        headers: { authorization: `Bearer ${landToken}` },
      })).body
    ).state;
    expect(rBefore.adaptiveState.level).toBe('INTERMEDIATE');

    // B. Inside ADVANCED transition window (between t2ChallengeApprovedAt and t3ResetAt)
    const midTick = Math.min(t3ResetAt - 1, t2ChallengeApprovedAt + 2);
    const rDuring = JSON.parse(
      (await app.inject({
        method: 'GET',
        url: `/api/replay/${sessionId}/state?tick=${midTick}&role=LAND_COMMANDER`,
        headers: { authorization: `Bearer ${landToken}` },
      })).body
    ).state;
    expect(rDuring.adaptiveState.level).toBe('ADVANCED');
    expect(rDuring.adaptiveState.degradationProfile.dropout.lossRate).toBe(0.35);

    // C. At/after baseline reset (t3ResetAt -> back to INTERMEDIATE)
    const rAfter = JSON.parse(
      (await app.inject({
        method: 'GET',
        url: `/api/replay/${sessionId}/state?tick=${t3ResetAt}&role=LAND_COMMANDER`,
        headers: { authorization: `Bearer ${landToken}` },
      })).body
    ).state;
    expect(rAfter.adaptiveState.level).toBe('INTERMEDIATE');
    expect(rAfter.adaptiveState.eventsUpToTick.some((e: any) => e.actionType === 'RESET_BASELINE')).toBe(true);

    // 2. Verify AAR integration (telemetry history + personalized evidence-based feedback)
    const aarDir = JSON.parse(
      (await app.inject({
        method: 'GET',
        url: `/api/aar/${sessionId}`,
        headers: { authorization: `Bearer ${directorToken}` },
      })).body
    ).report;

    expect(aarDir.adaptiveTelemetry).toBeDefined();
    expect(aarDir.adaptiveTelemetry.baselineLevel).toBe('INTERMEDIATE');
    expect(aarDir.adaptiveTelemetry.finalLevel).toBe('INTERMEDIATE');
    expect(aarDir.adaptiveTelemetry.rejectedCount).toBeGreaterThanOrEqual(1);
    expect(aarDir.adaptiveTelemetry.approvedCount).toBeGreaterThanOrEqual(2);
    expect(aarDir.adaptiveTelemetry.history.length).toBeGreaterThanOrEqual(4);

    // Personalized feedback includes concrete evidence without clinical diagnosis
    const aarTrainee = JSON.parse(
      (await app.inject({
        method: 'GET',
        url: `/api/aar/${sessionId}`,
        headers: { authorization: `Bearer ${landToken}` },
      })).body
    ).report;
    expect(aarTrainee.adaptiveTelemetry.rejectedCount).toBe(0); // Trainees do not see rejected proposals count
    expect(aarTrainee.personalizedFeedback).toBeDefined();
    expect(aarTrainee.personalizedFeedback.aiAssisted).toBe(false);
    expect(aarTrainee.personalizedFeedback.role).toBe('LAND_COMMANDER');
    expect(aarTrainee.personalizedFeedback.demonstratedStrengths.length).toBeGreaterThanOrEqual(1);
    expect(aarTrainee.personalizedFeedback.decisionPatterns[0]).toContain('Submitted');

    // 3. Simulate full server restart & verify complete adaptive history, feedback & replay survival
    await app.close();
    sessionManager.stopAllTimers();
    closeDatabase();

    reopenDatabase(dbPath);
    sessionManager.init();
    app = await createApp({ enableStatic: false });

    const dirReToken = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.token;
    const landReToken = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.token;

    const postRestartDash = JSON.parse(
      (await app.inject({
        method: 'GET',
        url: `/api/adaptive/${sessionId}`,
        headers: { authorization: `Bearer ${dirReToken}` },
      })).body
    );
    expect(postRestartDash.events.length).toBe(aarDir.adaptiveTelemetry.history.length);
    expect(postRestartDash.config.policyVersion).toBe('2026.11-DSSC-RULE-v1');

    const postRestartReplayMid = JSON.parse(
      (await app.inject({
        method: 'GET',
        url: `/api/replay/${sessionId}/state?tick=${midTick}&role=LAND_COMMANDER`,
        headers: { authorization: `Bearer ${landReToken}` },
      })).body
    ).state;
    expect(postRestartReplayMid.adaptiveState.level).toBe('ADVANCED');
  });
});
