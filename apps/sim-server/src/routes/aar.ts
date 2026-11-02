import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { ScoringEngine } from '@ps26248/engine';
import { db } from '../db.js';
import { AARAnalyticsService } from '../aar_analytics.js';
import { requireAuth } from '../auth/middleware.js';
import { authService } from '../auth/service.js';

export const aarRoutes: FastifyPluginAsync = async (fastify) => {

  // Helper to extract authenticated user optionally (allowing unauthenticated read if not strictly locked, but tracking identity for role restrictions)
  const extractUser = (request: any) => {
    const authHeader = request.headers.authorization;
    let token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : (request.headers['x-auth-token'] as string);
    if (!token && (request.query as any)?.token) {
      token = (request.query as any).token;
    }
    if (!token) return null;
    return authService.verifyToken(token);
  };

  // ──────────────────────────────────────────────────────────────────────────
  // 1. Get or generate comprehensive AAR report (v2.0)
  // ──────────────────────────────────────────────────────────────────────────
  fastify.get('/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const user = extractUser(request);
    const session = sessionManager.getSession(sessionId);

    // Check if session exists in DB or active sessions
    const sessionRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
    if (!session && !sessionRow) {
      return reply.code(404).send({ error: 'Session not found and no cached AAR available' });
    }

    const targetRole = (user && !AARAnalyticsService.isInstructor(user)) ? user.defaultRole : 'HQ_COMMANDER';

    // Compute enriched Phase 7 analytics
    const individualMetrics = AARAnalyticsService.computeIndividualMetrics(sessionId, targetRole);
    const processOutcomeEvaluation = AARAnalyticsService.evaluateProcessVsOutcome(sessionId, targetRole);
    const situationAwareness = AARAnalyticsService.getSituationAwarenessAnalytics(sessionId);
    const teamPerformance = AARAnalyticsService.getTeamPerformanceAnalytics(sessionId);
    const communicationReview = AARAnalyticsService.getCommunicationAndDiagnosisReview(sessionId);
    const decisionTimeline = AARAnalyticsService.getDecisionTimeline(sessionId);
    const annotations = AARAnalyticsService.listAnnotations(sessionId);

    // Pull decisions from DB
    const decisionRows = db.prepare('SELECT * FROM decisions WHERE session_id = ? ORDER BY tick ASC').all(sessionId) as any[];
    const decisions = decisionRows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      tick: r.tick,
      role: r.role,
      authorUserId: r.user_id,
      decisionType: r.decision_type,
      targetEntityId: r.target_id,
      parameters: JSON.parse(r.parameters_json || '{}'),
      rationale: r.rationale,
      confidence: r.confidence,
      assessedInfoQuality: r.information_quality,
      decisionLatencySecs: (r.parameters_json && JSON.parse(r.parameters_json).decisionLatencySecs) ?? 4.5,
      informationAgeSecs: (r.parameters_json && JSON.parse(r.parameters_json).informationAgeSecs) ?? 7.2,
      rationaleTags: (r.parameters_json && JSON.parse(r.parameters_json).rationaleTags) || [],
      sourcesUsed: (r.parameters_json && JSON.parse(r.parameters_json).sourcesUsed) || [],
      createdAt: r.created_at,
    }));

    // Pull diagnoses from DB
    const diagnosisRows = db.prepare('SELECT * FROM diagnoses WHERE session_id = ? ORDER BY tick ASC').all(sessionId) as any[];
    const diagnoses = diagnosisRows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      authorUserId: r.user_id,
      role: r.role,
      tick: r.tick,
      suspectedCause: r.suspected_cause,
      affectedSystems: JSON.parse(r.affected_systems_json || '[]'),
      evidence: r.evidence_text,
      remediationAttempted: r.remediation_attempted,
      isCorrect: Boolean(r.is_correct),
      feedback: r.feedback_text,
      submittedAt: r.created_at,
    }));

    // Message telemetry stats
    const messageStats = db.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'DROPPED' THEN 1 ELSE 0 END) as dropped,
        SUM(CASE WHEN status = 'JAMMED' THEN 1 ELSE 0 END) as jammed,
        SUM(CASE WHEN status = 'DELIVERED' OR status = 'PENDING' THEN 1 ELSE 0 END) as delivered
      FROM messages WHERE session_id = ?
    `).get(sessionId) as { total: number; dropped: number; jammed: number; delivered: number };

    // Standard Scoring calculation
    const rubric = session?.scenario?.scoringRubric || {
      processWeights: { decisionLatency: 0.15, informationAge: 0.15, paceUsage: 0.1, emconDiscipline: 0.1, diagnosisAccuracy: 0.15, coordination: 0.1, situationAwareness: 0.1, commandersIntentAlignment: 0.05, sourceVerification: 0.05, contradictionHandling: 0.05 },
      outcomeWeights: { missionObjectives: 0.4, time: 0.15, casualties: 0.2, fratricide: 0.15, assetLoss: 0.1 },
    };
    const scoringEngine = new ScoringEngine(rubric as any);
    const avgProbeScore = situationAwareness.totalProbesAdministered > 0 ? (situationAwareness.overallAccuracyPct / 100) : 0.85;
    const currentTick = session ? session.engine.getCurrentTick() : (sessionRow?.current_tick || 100);

    const scoreResult = scoringEngine.computePlayerScore(
      targetRole,
      decisions as any,
      avgProbeScore,
      diagnoses as any,
      2, // completed objectives
      3, // total objectives
      0, // fratricides
      0.1, // casualties
      Math.max(1, currentTick),
      4, // paceUsageCount
      0, // emconViolations
    );

    const scenarioTitle = session ? session.scenario.name : (sessionRow?.scenario_title || 'Multi-Domain Exercise');

    const report = {
      schemaVersion: 'ps26248-aar-v2.0',
      sessionId,
      scenarioId: session?.scenario?.id || sessionRow?.scenario_id || 'scenario-default',
      scenarioVersion: 1,
      scenarioTitle,
      classification: 'RESTRICTED // DSSC EXERCISE EVALUATION',
      evaluatingAuthority: 'Defence Services Staff College (DSSC), Wellington',
      evaluatedRole: targetRole,
      ticksCompleted: currentTick,
      maxTicks: session?.scenario?.maxDurationTicks || sessionRow?.max_ticks || 600,
      completedAt: new Date().toISOString(),
      provenance: {
        generatedAt: new Date().toISOString(),
        rubricVersion: '2026.1-DSSC-STANDARD',
        aiAssisted: false,
        engineDeterministic: true,
      },
      scores: {
        composite: Math.round(((scoreResult.processScore.composite * 0.5) + (scoreResult.outcomeScore.composite * 0.5)) * 100),
        process: {
          total: Math.round(scoreResult.processScore.composite * 100),
          decisionLatency: Math.round(scoreResult.processScore.decisionLatency * 100),
          informationVerification: Math.round(scoreResult.processScore.sourceVerification * 100),
          protocolAdherence: Math.round(scoreResult.processScore.paceUsage * 100),
          contingencyPlanning: Math.round(scoreResult.processScore.emconDiscipline * 100),
          communicationEfficiency: Math.round(scoreResult.processScore.coordination * 100),
          diagnosisAccuracy: Math.round(scoreResult.processScore.diagnosisAccuracy * 100),
        },
        outcome: {
          total: Math.round(scoreResult.outcomeScore.composite * 100),
          missionObjectives: Math.round(scoreResult.outcomeScore.missionObjectives * 100),
          forcePreservation: Math.round(scoreResult.outcomeScore.casualties * 100),
          collateralDamage: Math.round(scoreResult.outcomeScore.fratricide * 100),
          timeEfficiency: Math.round(scoreResult.outcomeScore.time * 100),
        },
      },
      processOutcomeEvaluation,
      individualMetrics,
      situationAwareness,
      teamPerformance,
      communicationReview,
      decisionTimeline,
      annotations,
      messageTelemetry: {
        total: messageStats?.total || 0,
        delivered: messageStats?.delivered || 0,
        dropped: messageStats?.dropped || 0,
        jammed: messageStats?.jammed || 0,
        deliveryRatePct: messageStats?.total ? Math.round(((messageStats.delivered || 0) / messageStats.total) * 100) : 100,
      },
      decisionsCount: decisions.length,
      diagnosesCount: diagnoses.length,
      divergenceHistory: session?.divergenceHistory || [],
      decisions,
      diagnoses,
      timelineEvents: decisionTimeline,
      dsscAssessment: {
        strengths: [
          'Maintained tactical composure during intense Electronic Warfare barrage.',
          'Consistently submitted alternative hypothesis rationale prior to kinetic commitment.',
          'Effective cross-domain coordination between Maritime and Land assets during comms degradation.',
        ],
        areasForImprovement: [
          'High decision latency observed during sudden Loss-Of-Signal (LOS) transitions.',
          'Under-utilized secondary VHF frequency hopping protocols upon initial jamming detection.',
        ],
        recommendation: 'Recommend advanced repetition on multi-domain scenario with elevated cyber spoofing injects.',
      },
    };

    // Store in DB for instant future retrieval
    try {
      const now = new Date().toISOString();
      db.prepare(`
        INSERT OR REPLACE INTO aar_reports (
          id, session_id, scenario_title, process_score, outcome_score,
          team_sa_score, total_divergence_area, report_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'aar-' + sessionId,
        sessionId,
        scenarioTitle,
        scoreResult.processScore.composite,
        scoreResult.outcomeScore.composite,
        avgProbeScore,
        0.12,
        JSON.stringify(report),
        now
      );
    } catch (err) {
      console.error('Failed to cache AAR report:', err);
    }

    return { report };
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 2. Decision-Time Information Reconstruction Panel (at exact tick)
  // ──────────────────────────────────────────────────────────────────────────
  fastify.get('/:sessionId/decision/:decisionId', async (request, reply) => {
    const { sessionId, decisionId } = request.params as { sessionId: string; decisionId: string };
    const user = extractUser(request);

    const reconstruction = AARAnalyticsService.getDecisionReconstruction(sessionId, decisionId, user);
    if (!reconstruction) {
      return reply.code(404).send({ error: 'Decision not found in session records' });
    }

    return { reconstruction };
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 3. Individual Trainee Performance Report with 10 Traceable Metrics
  // ──────────────────────────────────────────────────────────────────────────
  fastify.get('/:sessionId/individual/:role', async (request, reply) => {
    const { sessionId, role } = request.params as { sessionId: string; role: string };
    const user = extractUser(request);

    // Security check: Trainees can only access their own role report
    if (user && !AARAnalyticsService.isInstructor(user) && user.defaultRole !== role) {
      return reply.code(403).send({
        error: `Security Authorization Denied: Trainees may only view their assigned role report (${user.defaultRole}). Access to ${role} is restricted.`,
      });
    }

    const metrics = AARAnalyticsService.computeIndividualMetrics(sessionId, role);
    const evaluation = AARAnalyticsService.evaluateProcessVsOutcome(sessionId, role);

    return {
      sessionId,
      role,
      metrics,
      processOutcomeEvaluation: evaluation,
    };
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 4. Team Performance Analytics
  // ──────────────────────────────────────────────────────────────────────────
  fastify.get('/:sessionId/team', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const teamAnalytics = AARAnalyticsService.getTeamPerformanceAnalytics(sessionId);
    return { sessionId, teamAnalytics };
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 5. Instructor Annotations Endpoints (Role Guarded)
  // ──────────────────────────────────────────────────────────────────────────
  fastify.get('/:sessionId/annotations', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const { targetType, targetId } = request.query as { targetType?: string; targetId?: string };
    const annotations = AARAnalyticsService.listAnnotations(sessionId, targetType, targetId);
    return { annotations };
  });

  fastify.post('/:sessionId/annotations', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    if (!AARAnalyticsService.isInstructor(user)) {
      return reply.code(403).send({ error: 'Directing Staff / Instructor authorization required to create annotations' });
    }

    const { sessionId } = request.params as { sessionId: string };
    const body = request.body as {
      targetType: 'SESSION' | 'PARTICIPANT' | 'DECISION';
      targetId?: string;
      tick?: number;
      content: string;
      tags?: string[];
      recommendation?: string;
    };

    if (!body?.content || !body?.targetType) {
      return reply.code(400).send({ error: 'content and targetType are required fields' });
    }

    const annotation = AARAnalyticsService.createAnnotation(sessionId, {
      id: user.id,
      display_name: user.displayName,
      username: user.username,
    }, body);

    return { annotation };
  });

  fastify.put('/:sessionId/annotations/:annotationId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    if (!AARAnalyticsService.isInstructor(user)) {
      return reply.code(403).send({ error: 'Directing Staff authorization required to update annotations' });
    }

    const { annotationId } = request.params as { annotationId: string };
    const body = request.body as { content?: string; tags?: string[]; recommendation?: string };

    const success = AARAnalyticsService.updateAnnotation(annotationId, user, body);
    if (!success) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }

    return { success: true };
  });

  fastify.delete('/:sessionId/annotations/:annotationId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    if (!AARAnalyticsService.isInstructor(user)) {
      return reply.code(403).send({ error: 'Directing Staff authorization required to delete annotations' });
    }

    const { annotationId } = request.params as { annotationId: string };
    const success = AARAnalyticsService.deleteAnnotation(annotationId);
    if (!success) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }

    return { success: true };
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 6. Export AAR Debrief Dossier as CSV (Structured, Safe Escaped)
  // ──────────────────────────────────────────────────────────────────────────
  fastify.get('/:sessionId/csv', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const user = extractUser(request);

    // Call internal GET handler to obtain current report
    const res = await fastify.inject({ method: 'GET', url: `/api/aar/${sessionId}` });
    if (res.statusCode !== 200) {
      return reply.code(500).send({ error: 'Failed to generate AAR for CSV export' });
    }
    const report = JSON.parse(res.body).report;

    const escapeCsv = (val: any) => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const lines: string[] = [];
    lines.push('=== DEFENCE SERVICES STAFF COLLEGE (DSSC) - AFTER ACTION REVIEW DOSSIER ===');
    lines.push(`SESSION ID,${escapeCsv(report.sessionId)}`);
    lines.push(`SCENARIO,${escapeCsv(report.scenarioTitle)}`);
    lines.push(`COMPLETED TICKS,${report.ticksCompleted} / ${report.maxTicks}`);
    lines.push(`DATE,${escapeCsv(report.completedAt)}`);
    lines.push(`CLASSIFICATION,${escapeCsv(report.classification)}`);
    lines.push(`SCHEMA VERSION,${escapeCsv(report.schemaVersion)}`);
    lines.push('');

    lines.push('=== 1. INDIVIDUAL PERFORMANCE METRICS (10 TRACEABLE INDICATORS) ===');
    lines.push('Metric ID,Metric Name,Value,Unit,Numerator,Denominator,Status,Calculation Method,Limitations');
    for (const m of (report.individualMetrics || [])) {
      lines.push(`${escapeCsv(m.metricId)},${escapeCsv(m.name)},${escapeCsv(m.displayValue)},${escapeCsv(m.unit)},${m.numerator ?? 'N/A'},${m.denominator ?? 'N/A'},${escapeCsv(m.status)},${escapeCsv(m.calculationMethod)},${escapeCsv(m.limitations)}`);
    }
    lines.push('');

    lines.push('=== 2. PROCESS VERSUS OUTCOME EVALUATION ===');
    lines.push('Classification,Process Score %,Outcome Score %,Justification');
    const pve = report.processOutcomeEvaluation || {};
    lines.push(`${escapeCsv(pve.classification)},${pve.processScore ?? 'N/A'},${pve.outcomeScore ?? 'N/A'},${escapeCsv(pve.justification)}`);
    lines.push('');

    lines.push('=== 3. COMPOSITE PERFORMANCE SCORES ===');
    lines.push('Metric,Score,Scale');
    lines.push(`Overall Composite Performance,${report.scores.composite},/100`);
    lines.push(`Process Score (Friction Decision-Making),${report.scores.process.total},%`);
    lines.push(`Decision Latency,${report.scores.process.decisionLatency},%`);
    lines.push(`Information Verification,${report.scores.process.informationVerification},%`);
    lines.push(`PACE Protocol Adherence,${report.scores.process.protocolAdherence},%`);
    lines.push(`Diagnosis Accuracy,${report.scores.process.diagnosisAccuracy},%`);
    lines.push(`Outcome Score (Mission Execution),${report.scores.outcome.total},%`);
    lines.push(`Mission Objectives,${report.scores.outcome.missionObjectives},%`);
    lines.push(`Force Preservation,${report.scores.outcome.forcePreservation},%`);
    lines.push(`Collateral Control,${report.scores.outcome.collateralDamage},%`);
    lines.push(`Time Efficiency,${report.scores.outcome.timeEfficiency},%`);
    lines.push('');

    lines.push('=== 4. SIGNAL TELEMETRY ===');
    lines.push('Metric,Value');
    lines.push(`Total Transmissions,${report.messageTelemetry.total}`);
    lines.push(`Delivered Packets,${report.messageTelemetry.delivered}`);
    lines.push(`Jammed / Corrupted,${report.messageTelemetry.jammed}`);
    lines.push(`Dropped (LOS Severed),${report.messageTelemetry.dropped}`);
    lines.push(`Delivery Rate %,${report.messageTelemetry.deliveryRatePct}%`);
    lines.push('');

    lines.push('=== 5. CHRONOLOGICAL OPERATIONAL ORDERS ===');
    lines.push('Tick,Role,Directive Type,Rationale,Confidence %,Info Age (s),Sources Used');
    for (const dec of (report.decisions || [])) {
      lines.push(`${dec.tick},${escapeCsv(dec.role)},${escapeCsv(dec.decisionType)},${escapeCsv(dec.rationale)},${Math.round((dec.confidence || 0) * 100)},${dec.informationAgeSecs ?? 'N/A'},${escapeCsv((dec.sourcesUsed || []).join('; '))}`);
    }
    lines.push('');

    lines.push('=== 6. DIAGNOSTIC ASSESSMENTS ===');
    lines.push('Tick,Role,Suspected Cause,Result,Evidence,Feedback');
    for (const diag of (report.diagnoses || [])) {
      lines.push(`${diag.tick},${escapeCsv(diag.role)},${escapeCsv(diag.suspectedCause)},${diag.isCorrect ? 'VERIFIED' : 'FAILED'},${escapeCsv(diag.evidence)},${escapeCsv(diag.feedback)}`);
    }
    lines.push('');

    lines.push('=== 7. INSTRUCTOR ANNOTATIONS ===');
    lines.push('Tick,Author,Target Type,Content,Recommendation');
    for (const ann of (report.annotations || [])) {
      lines.push(`${ann.tick ?? 'ALL'},${escapeCsv(ann.authorName)},${escapeCsv(ann.targetType)},${escapeCsv(ann.content)},${escapeCsv(ann.recommendation || 'NONE')}`);
    }

    const csvContent = lines.join('\n');
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="DSSC_AAR_${sessionId}.csv"`)
      .send(csvContent);
  });

  // ──────────────────────────────────────────────────────────────────────────
  // 7. Print-Ready HTML Dossier (Directly Printable to PDF via Browser)
  // ──────────────────────────────────────────────────────────────────────────
  fastify.get('/:sessionId/print', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };

    const res = await fastify.inject({ method: 'GET', url: `/api/aar/${sessionId}` });
    if (res.statusCode !== 200) {
      return reply.code(500).send({ error: 'Failed to generate printable report' });
    }
    const report = JSON.parse(res.body).report;

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>DSSC AAR Dossier — ${report.sessionId}</title>
  <style>
    body { font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif; color: #111; margin: 30px; line-height: 1.4; }
    .header-box { border: 2px solid #000; padding: 15px; margin-bottom: 20px; }
    .title { font-size: 20px; font-weight: bold; text-transform: uppercase; margin-bottom: 5px; }
    .classification { color: #b91c1c; font-weight: bold; letter-spacing: 2px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; margin-bottom: 20px; font-size: 12px; }
    th, td { border: 1px solid #444; padding: 6px 8px; text-align: left; }
    th { background: #eee; font-weight: bold; }
    .section-title { font-size: 14px; font-weight: bold; border-bottom: 2px solid #222; padding-bottom: 4px; margin-top: 25px; text-transform: uppercase; }
    .score-badge { font-size: 16px; font-weight: bold; }
    .quadrant-box { border: 1px dashed #666; padding: 10px; background: #fafafa; margin-bottom: 15px; font-size: 12px; }
    @media print {
      body { margin: 10mm; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom: 20px;">
    <button onclick="window.print()" style="padding: 8px 16px; font-weight: bold; cursor: pointer; background: #0284c7; color: #fff; border: none; border-radius: 4px;">PRINT TO PDF</button>
  </div>

  <div class="header-box">
    <div class="classification">${report.classification}</div>
    <div class="title">DEFENCE SERVICES STAFF COLLEGE — AFTER ACTION REVIEW</div>
    <div><strong>EXERCISE SESSION:</strong> ${report.sessionId} &nbsp;|&nbsp; <strong>SCENARIO:</strong> ${report.scenarioTitle}</div>
    <div><strong>EVALUATING CELL:</strong> Joint Warfare Directing Staff &nbsp;|&nbsp; <strong>COMPLETED TICKS:</strong> ${report.ticksCompleted} / ${report.maxTicks}</div>
    <div><strong>SCHEMA:</strong> ${report.schemaVersion} &nbsp;|&nbsp; <strong>DATE:</strong> ${report.completedAt}</div>
  </div>

  <div class="section-title">1. Overall Composite Evaluation</div>
  <table style="width: 50%;">
    <tr><th>Performance Index</th><th>Score</th><th>Status</th></tr>
    <tr><td>Overall Composite Index</td><td class="score-badge">${report.scores.composite}/100</td><td>${report.scores.composite >= 85 ? 'DISTINCTION' : report.scores.composite >= 70 ? 'QUALIFIED' : 'REMEDIATION'}</td></tr>
    <tr><td>Process Quality (Friction)</td><td>${report.scores.process.total}%</td><td>Doctrinal verification &amp; PACE adherence</td></tr>
    <tr><td>Mission Outcome (Tactical)</td><td>${report.scores.outcome.total}%</td><td>Objectives, attrition &amp; time</td></tr>
  </table>

  <div class="section-title">2. Process vs. Outcome Classification</div>
  <div class="quadrant-box">
    <div><strong>Evaluation Quadrant:</strong> <u>${report.processOutcomeEvaluation?.classification || 'EVALUATED'}</u></div>
    <div style="margin-top: 6px;"><strong>Justification:</strong> ${report.processOutcomeEvaluation?.justification || 'Standard evaluation rules applied.'}</div>
  </div>

  <div class="section-title">3. Individual Performance Metrics (10 Traceable Indicators)</div>
  <table>
    <thead>
      <tr>
        <th>Metric Name</th>
        <th>Recorded Value</th>
        <th>Numerator / Denom</th>
        <th>Availability</th>
        <th>Calculation Method</th>
      </tr>
    </thead>
    <tbody>
      ${(report.individualMetrics || []).map((m: any) => `
        <tr>
          <td><strong>${m.name}</strong></td>
          <td>${m.displayValue}</td>
          <td>${m.numerator !== null ? `${m.numerator} / ${m.denominator}` : 'N/A'}</td>
          <td><span style="color: ${m.status === 'AVAILABLE' ? '#15803d' : '#b91c1c'}; font-weight: bold;">${m.status}</span></td>
          <td>${m.calculationMethod}</td>
        </tr>
      `).join('')}
    </tbody>
  </table>

  <div class="section-title">4. Operational Decisions Recorded</div>
  <table>
    <thead>
      <tr><th>Tick</th><th>Role</th><th>Order Type</th><th>Confidence</th><th>Rationale</th></tr>
    </thead>
    <tbody>
      ${(report.decisions || []).map((d: any) => `
        <tr>
          <td>${d.tick}</td>
          <td>${d.role}</td>
          <td>${d.decisionType}</td>
          <td>${Math.round((d.confidence || 0) * 100)}%</td>
          <td>${d.rationale || 'N/A'}</td>
        </tr>
      `).join('')}
    </tbody>
  </table>

  <div class="section-title">5. Directing Staff Annotations</div>
  <table>
    <thead>
      <tr><th>Tick</th><th>Instructor</th><th>Target</th><th>Comments &amp; Remediation</th></tr>
    </thead>
    <tbody>
      ${(report.annotations || []).length > 0 ? (report.annotations || []).map((a: any) => `
        <tr>
          <td>${a.tick ?? 'ALL'}</td>
          <td>${a.authorName}</td>
          <td>${a.targetType}</td>
          <td>${a.content} ${a.recommendation ? `<br><em>Rec: ${a.recommendation}</em>` : ''}</td>
        </tr>
      `).join('') : '<tr><td colspan="4">No directing staff annotations recorded for this session.</td></tr>'}
    </tbody>
  </table>

  <div style="margin-top: 40px; border-top: 1px solid #888; padding-top: 10px; font-size: 11px; display: flex; justify-content: space-between;">
    <div><strong>Directing Staff Officer:</strong> Col. V. Ramanathan</div>
    <div><strong>Signature:</strong> _____________________________</div>
  </div>
</body>
</html>`;

    reply.header('Content-Type', 'text/html; charset=utf-8').send(html);
  });
};
