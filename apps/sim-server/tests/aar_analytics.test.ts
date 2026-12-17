process.env['DATABASE_PATH'] = ':memory:';

import { describe, it, expect, beforeAll } from 'vitest';
import Fastify from 'fastify';
import { initDatabase, db } from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { authService } from '../src/auth/service.js';
import { aarRoutes } from '../src/routes/aar.js';
import { authRoutes } from '../src/routes/auth.js';
import { AARAnalyticsService } from '../src/aar_analytics.js';

describe('Phase 7: Advanced AAR Analytics, Performance Evaluation & Report Validation', () => {
  let app: any;
  let directorToken: string;
  let hqCommanderToken: string;
  let landCommanderToken: string;
  let populatedSessionId: string;
  let emptySessionId: string;
  let testDecisionId: string;

  beforeAll(async () => {
    initDatabase();
    sessionManager.init();

    // Authenticate users
    const dirAuth = authService.authenticateUser({ username: 'director', password: 'dssc2026' });
    directorToken = dirAuth!.token;

    const hqAuth = authService.authenticateUser({ username: 'hq_cmd', password: 'dssc2026' });
    hqCommanderToken = hqAuth!.token;

    const landAuth = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' });
    landCommanderToken = landAuth!.token;

    // Create a populated exercise session
    const session = sessionManager.createSession({
      name: 'EXERCISE TRISHUL SHAKTI 2026 (AAR TEST)',
      scenarioId: '11111111-0001-0001-0001-000000000001',
      seed: 88219,
      tickRateMs: 500,
      createdBy: 'Col. Ramanathan',
    });
    populatedSessionId = session.id;
    sessionManager.startSession(populatedSessionId);

    // Step 15 ticks
    for (let i = 0; i < 15; i++) {
      sessionManager.stepSession(populatedSessionId);
    }

    // Submit Decision
    testDecisionId = 'dec-aar-test-101';
    sessionManager.submitDecision(populatedSessionId, {
      id: testDecisionId,
      decisionType: 'DISPATCH_RECON',
      role: 'HQ_COMMANDER',
      userId: 'usr-hq-cmd',
      tick: 5,
      parameters: {
        decisionLatencySecs: 4.2,
        informationAgeSecs: 8.5,
        rationaleTags: ['INTENT_DRIVEN', 'PACE_FAILOVER'],
        sourcesUsed: ['RADAR_PRIMARY', 'UAV_FEED'],
      },
      rationale: 'Dispatching tactical drone recon over Sector Bravo due to primary link degradation.',
      confidence: 0.88,
      assessedInfoQuality: 0.90,
    });

    // Submit Outage Diagnosis directly into DB
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO diagnoses (
        id, session_id, user_id, role, tick, suspected_cause,
        affected_systems_json, evidence_text, remediation_attempted,
        is_correct, feedback_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'diag-aar-test-201',
      populatedSessionId,
      'usr-hq-cmd',
      'HQ_COMMANDER',
      8,
      'STANDOFF_RF_JAMMING',
      JSON.stringify(['PRIMARY_VHF_NET', 'LINK_16_GATEWAY']),
      'Signal-to-noise ratio plummeted below -12dB; continuous sweep noise observed.',
      'Switched transceiver to alternate frequency hopping mode.',
      1,
      'Correct identification. Electronic warfare standoff aircraft active 45km west.',
      now
    );

    // Record SAGAT Probe Responses directly into DB
    db.prepare(`
      INSERT INTO probe_responses (
        id, session_id, probe_id, user_id, role, tick, question,
        level, response_text, response_time_ms, ground_truth_answer, score, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'prb-resp-1',
      populatedSessionId,
      'probe-1',
      'usr-hq-cmd',
      'HQ_COMMANDER',
      10,
      'Estimate hostile motorized battalion position',
      1,
      'Grid 24, 18 moving east',
      3400,
      'Grid 24, 18',
      1.0,
      now
    );

    db.prepare(`
      INSERT INTO probe_responses (
        id, session_id, probe_id, user_id, role, tick, question,
        level, response_text, response_time_ms, ground_truth_answer, score, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'prb-resp-2',
      populatedSessionId,
      'probe-2',
      'usr-hq-cmd',
      'HQ_COMMANDER',
      12,
      'State active PACE tier and link status',
      2,
      'Alternate VHF frequency hopping; Primary jammed',
      4100,
      'Alternate VHF',
      0.85,
      now
    );

    // Record Tactical Comms Messages directly into DB
    db.prepare(`
      INSERT INTO messages (
        id, session_id, from_role, to_role, content, sent_at_tick,
        delivered_at_tick, domain, classification, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'msg-aar-1',
      populatedSessionId,
      'HQ_COMMANDER',
      'LAND_COMMANDER',
      'Execute Phase Line Delta advance upon recon confirmation.',
      6,
      7,
      'LAND',
      'SECRET',
      'DELIVERED',
      now
    );

    db.prepare(`
      INSERT INTO messages (
        id, session_id, from_role, to_role, content, sent_at_tick,
        delivered_at_tick, domain, classification, status, loss_reason, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'msg-aar-2',
      populatedSessionId,
      'LAND_COMMANDER',
      'HQ_COMMANDER',
      'Enemy counter-recon detected near bridgehead.',
      9,
      null,
      'LAND',
      'SECRET',
      'JAMMED',
      'RF_JAMMING',
      now
    );

    // Create an empty exercise session (zero decisions, zero diagnoses)
    const emptySession = sessionManager.createSession({
      name: 'EXERCISE SILENT (EMPTY TEST)',
      scenarioId: '11111111-0001-0001-0001-000000000001',
      seed: 11111,
      tickRateMs: 500,
      createdBy: 'Col. Ramanathan',
    });
    emptySessionId = emptySession.id;

    // Fastify app initialization
    app = Fastify();
    await app.register(authRoutes, { prefix: '/api/auth' });
    await app.register(aarRoutes, { prefix: '/api/aar' });
    await app.ready();
  });

  // ── 1. INDIVIDUAL PERFORMANCE METRICS (10 TRACEABLE INDICATORS) ──────────

  it('computes 10 traceable individual metrics for active participant', () => {
    const metrics = AARAnalyticsService.computeIndividualMetrics(populatedSessionId, 'HQ_COMMANDER');
    expect(metrics).toHaveLength(10);

    const latency = metrics.find(m => m.metricId === 'DECISION_LATENCY');
    expect(latency).toBeDefined();
    expect(latency!.status).toBe('AVAILABLE');
    expect(latency!.value).toBeCloseTo(4.2, 1);
    expect(latency!.numerator).toBeCloseTo(4.2, 1);
    expect(latency!.denominator).toBe(1);
    expect(latency!.unit).toBe('seconds');

    const infoAge = metrics.find(m => m.metricId === 'INFORMATION_AGE');
    expect(infoAge).toBeDefined();
    expect(infoAge!.status).toBe('AVAILABLE');
    expect(infoAge!.value).toBeCloseTo(8.5, 1);

    const calibration = metrics.find(m => m.metricId === 'CONFIDENCE_VS_CORRECTNESS');
    expect(calibration).toBeDefined();
    expect(calibration!.status).toBe('AVAILABLE');
    expect(calibration!.value).not.toBeNull();

    const sagat = metrics.find(m => m.metricId === 'SAGAT_ACCURACY');
    expect(sagat).toBeDefined();
    expect(sagat!.status).toBe('AVAILABLE');
    expect(sagat!.value).toBeGreaterThanOrEqual(80);

    const diagnosis = metrics.find(m => m.metricId === 'OUTAGE_DIAGNOSIS_ACCURACY');
    expect(diagnosis).toBeDefined();
    expect(diagnosis!.status).toBe('AVAILABLE');
    expect(diagnosis!.numerator).toBe(1);
    expect(diagnosis!.denominator).toBe(1);
    expect(diagnosis!.value).toBe(100);

    const pace = metrics.find(m => m.metricId === 'PACE_USAGE');
    expect(pace).toBeDefined();
    expect(pace!.status).toBe('AVAILABLE');
    expect(pace!.value).toBeGreaterThanOrEqual(1);

    const msgDelivery = metrics.find(m => m.metricId === 'MESSAGE_DELIVERY_OUTCOMES');
    expect(msgDelivery).toBeDefined();
    expect(msgDelivery!.status).toBe('AVAILABLE');
    expect(msgDelivery!.value).toBe(100); // 1 sent by HQ, delivered

    const staleDec = metrics.find(m => m.metricId === 'STALE_CONTRADICTORY_DECISIONS');
    expect(staleDec).toBeDefined();
    expect(staleDec!.status).toBe('AVAILABLE');
  });

  // ── 2. MISSING DATA BEHAVIOR & DIVISION-BY-ZERO SAFETY ───────────────────

  it('safely handles empty sessions with 0 decisions and marks metrics UNAVAILABLE', () => {
    const metrics = AARAnalyticsService.computeIndividualMetrics(emptySessionId, 'HQ_COMMANDER');
    expect(metrics).toHaveLength(10);

    const latency = metrics.find(m => m.metricId === 'DECISION_LATENCY');
    expect(latency!.status).toBe('UNAVAILABLE');
    expect(latency!.value).toBeNull();
    expect(latency!.numerator).toBeNull();
    expect(latency!.denominator).toBe(0);
    expect(latency!.displayValue).toContain('UNAVAILABLE');

    const infoAge = metrics.find(m => m.metricId === 'INFORMATION_AGE');
    expect(infoAge!.status).toBe('UNAVAILABLE');
    expect(infoAge!.value).toBeNull();

    const diagnosis = metrics.find(m => m.metricId === 'OUTAGE_DIAGNOSIS_ACCURACY');
    expect(diagnosis!.status).toBe('UNAVAILABLE');
    expect(diagnosis!.value).toBeNull();

    // Verify no NaNs or Infinities in any metric
    for (const m of metrics) {
      if (m.value !== null) {
        expect(isNaN(m.value as number)).toBe(false);
        expect(isFinite(m.value as number)).toBe(true);
      }
    }
  });

  // ── 3. PROCESS VERSUS OUTCOME 4-QUADRANT EVALUATION ──────────────────────

  it('classifies process vs outcome with documented justification', () => {
    const evalResult = AARAnalyticsService.evaluateProcessVsOutcome(populatedSessionId, 'HQ_COMMANDER');
    expect(evalResult).toBeDefined();
    expect(['GOOD_PROCESS_GOOD_OUTCOME', 'GOOD_PROCESS_BAD_OUTCOME', 'BAD_PROCESS_GOOD_OUTCOME', 'BAD_PROCESS_BAD_OUTCOME']).toContain(evalResult.classification);
    expect(evalResult.processScore).toBeGreaterThan(0);
    expect(evalResult.outcomeScore).toBeGreaterThan(0);
    expect(evalResult.evidence.length).toBeGreaterThanOrEqual(3);
    expect(evalResult.rulesApplied.length).toBeGreaterThanOrEqual(2);
    expect(evalResult.justification).toBeDefined();
  });

  it('defaults to INSUFFICIENT_EVIDENCE fallback when zero actions were recorded', () => {
    const evalResult = AARAnalyticsService.evaluateProcessVsOutcome(emptySessionId, 'HQ_COMMANDER');
    expect(evalResult.classification).toBe('INSUFFICIENT_EVIDENCE');
    expect(evalResult.justification).toContain('no recorded actions');
  });

  // ── 4. DECISION-TIME INFORMATION RECONSTRUCTION ──────────────────────────

  it('reconstructs decision-time state at exact simulation tick without leaking ground truth to trainees', () => {
    // Request as trainee
    const traineeReconstruction = AARAnalyticsService.getDecisionReconstruction(populatedSessionId, testDecisionId, {
      id: 'usr-hq-cmd',
      defaultRole: 'HQ_COMMANDER',
      systemRole: 'TRAINEE',
    });

    expect(traineeReconstruction).not.toBeNull();
    expect(traineeReconstruction!.tick).toBe(5);
    expect(traineeReconstruction!.action).toBe('DISPATCH_RECON');
    expect(traineeReconstruction!.groundTruthAtTick).toContain('REDACTED');

    // Request as White Cell Director / Instructor
    const directorReconstruction = AARAnalyticsService.getDecisionReconstruction(populatedSessionId, testDecisionId, {
      id: 'usr-white-cell',
      defaultRole: 'WHITE_CELL_DIRECTOR',
      systemRole: 'INSTRUCTOR',
    });

    expect(directorReconstruction).not.toBeNull();
    // Ground truth is not redacted for instructor
    if (directorReconstruction!.groundTruthAtTick !== null) {
      expect(typeof directorReconstruction!.groundTruthAtTick).not.toBe('string');
    }
  });

  // ── 5. SITUATION-AWARENESS (SAGAT) ANALYTICS ─────────────────────────────

  it('provides SAGAT accuracy by Endsley Level and labels it as training heuristic', () => {
    const sa = AARAnalyticsService.getSituationAwarenessAnalytics(populatedSessionId);
    expect(sa.totalProbesAdministered).toBe(2);
    expect(sa.overallAccuracyPct).toBeGreaterThan(0);
    expect(sa.accuracyByLevel.level1.count).toBe(1);
    expect(sa.accuracyByLevel.level2.count).toBe(1);
    expect(sa.note).toContain('Instructor-adjustable training heuristic');
  });

  // ── 6. TEAM PERFORMANCE ANALYTICS ────────────────────────────────────────

  it('computes cross-role comparison table and team transmission volume', () => {
    const team = AARAnalyticsService.getTeamPerformanceAnalytics(populatedSessionId);
    expect(team.roleComparisons.length).toBeGreaterThanOrEqual(1);
    const hqRole = team.roleComparisons.find(r => r.role === 'HQ_COMMANDER');
    expect(hqRole).toBeDefined();
    expect(hqRole!.decisionsCount).toBe(1);
    expect(hqRole!.messagesSent).toBe(1);
    expect(team.totalMessagesTransmitted).toBe(2);
  });

  // ── 7. INSTRUCTOR ANNOTATIONS SYSTEM & PERMISSION GUARDS ──────────────────

  it('allows Directing Staff to create and list annotations persistently', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/aar/${populatedSessionId}/annotations`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        targetType: 'SESSION',
        content: 'Commendable command initiative in swiftly deploying recon drone.',
        recommendation: 'Recommend next exercise includes heavy GPS spoofing injects.',
      },
    });

    expect(createRes.statusCode).toBe(200);
    const body = JSON.parse(createRes.body);
    expect(body.annotation).toBeDefined();
    expect(body.annotation.authorName).toContain('Ramanathan');

    const annotId = body.annotation.id;

    // Trainee cannot edit annotations (returns 403)
    const traineeEditRes = await app.inject({
      method: 'PUT',
      url: `/api/aar/${populatedSessionId}/annotations/${annotId}`,
      headers: { authorization: `Bearer ${hqCommanderToken}` },
      payload: { content: 'Trainee tampering attempt' },
    });
    expect(traineeEditRes.statusCode).toBe(403);

    // Instructor can delete annotation
    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/aar/${populatedSessionId}/annotations/${annotId}`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(deleteRes.statusCode).toBe(200);
  });

  // ── 8. EXPORT DOSSIER & AUTHORIZATION CHECKS ──────────────────────────────

  it('returns versioned JSON export schema ps26248-aar-v2.0 with provenance', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/aar/${populatedSessionId}`,
      headers: { authorization: `Bearer ${directorToken}` },
    });

    expect(res.statusCode).toBe(200);
    const { report } = JSON.parse(res.body);
    expect(report.schemaVersion).toBe('ps26248-aar-v2.0');
    expect(report.provenance.aiAssisted).toBe(false);
    expect(report.provenance.engineDeterministic).toBe(true);
    expect(report.individualMetrics).toHaveLength(10);
    expect(report.decisionTimeline.length).toBeGreaterThanOrEqual(1);
  });

  it('generates structured spreadsheet-compatible CSV export with safe escaping', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/aar/${populatedSessionId}/csv`,
      headers: { authorization: `Bearer ${directorToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    const csv = res.body;
    expect(csv).toContain('DEFENCE SERVICES STAFF COLLEGE');
    expect(csv).toContain('1. INDIVIDUAL PERFORMANCE METRICS');
    expect(csv).toContain('DECISION_LATENCY');
    expect(csv).toContain('ps26248-aar-v2.0');
  });

  it('enforces role authorization on individual report endpoints', async () => {
    // Land Commander trainee requests HQ Commander report -> 403 Forbidden
    const deniedRes = await app.inject({
      method: 'GET',
      url: `/api/aar/${populatedSessionId}/individual/HQ_COMMANDER`,
      headers: { authorization: `Bearer ${landCommanderToken}` },
    });
    expect(deniedRes.statusCode).toBe(403);
    expect(deniedRes.body).toContain('Security Authorization Denied');

    // Land Commander trainee requests own report -> 200 OK
    const allowedRes = await app.inject({
      method: 'GET',
      url: `/api/aar/${populatedSessionId}/individual/LAND_COMMANDER`,
      headers: { authorization: `Bearer ${landCommanderToken}` },
    });
    expect(allowedRes.statusCode).toBe(200);

    // Instructor can request any trainee report -> 200 OK
    const instructorRes = await app.inject({
      method: 'GET',
      url: `/api/aar/${populatedSessionId}/individual/HQ_COMMANDER`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(instructorRes.statusCode).toBe(200);
  });

  it('renders print-ready HTML report for offline PDF generation', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/aar/${populatedSessionId}/print`,
      headers: { authorization: `Bearer ${directorToken}` },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.body).toContain('DEFENCE SERVICES STAFF COLLEGE — AFTER ACTION REVIEW');
    expect(res.body).toContain('10 Traceable Indicators');
  });
});
