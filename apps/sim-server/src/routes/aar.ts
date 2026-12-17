import crypto from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { ScoringEngine } from '@ps26248/engine';
import { db } from '../db.js';
import { AARAnalyticsService } from '../aar_analytics.js';
import { adaptiveManager } from '../adaptive_manager.js';
import { requireAuth, enforcePermission, resolveSessionAccess, type SessionAccessResult } from '../auth/middleware.js';
import { auditService } from '../audit_service.js';
import { exportRateLimiter } from '../auth/crypto.js';
import type { AuthUser } from '../auth/permissions.js';

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeCsv(val: unknown): string {
  if (val === null || val === undefined) return '""';
  let str = String(val).replace(/"/g, '""');
  // Mitigate CSV formula injection in spreadsheet tools
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str}"`;
}

export function buildAuthorizedAarReport(sessionId: string, user: AuthUser, access: SessionAccessResult) {
  const session = sessionManager.getSession(sessionId);
  const sessionRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId) as any;
  if (!session && !sessionRow) return null;

  const isInstructor = AARAnalyticsService.isInstructor(user);
  const isObserver = access.effectiveRole === 'OBSERVER' && !isInstructor;
  const targetRole = isInstructor ? 'ALL' : access.effectiveRole;
  const evalRole = isInstructor ? 'HQ_COMMANDER' : access.effectiveRole;

  const individualMetrics = isObserver
    ? []
    : AARAnalyticsService.computeIndividualMetrics(sessionId, targetRole === 'ALL' ? 'HQ_COMMANDER' : targetRole);
  const processOutcomeEvaluation = isObserver
    ? {
        classification: 'INSUFFICIENT_EVIDENCE' as const,
        processScore: 0,
        outcomeScore: 0,
        thresholds: { process: 60, outcome: 60 },
        evidence: ['Observer view provides session summary only. Individual officer evaluations remain restricted.'],
        rulesApplied: [],
        justification: 'Observer accounts are restricted from individual officer grading dossiers.',
      }
    : AARAnalyticsService.evaluateProcessVsOutcome(sessionId, evalRole);

  const situationAwareness = AARAnalyticsService.getSituationAwarenessAnalytics(sessionId, isInstructor);
  const teamPerformance = AARAnalyticsService.getTeamPerformanceAnalytics(sessionId);
  const communicationReview = AARAnalyticsService.getCommunicationAndDiagnosisReview(sessionId);
  const decisionTimeline = AARAnalyticsService.getDecisionTimeline(
    sessionId,
    isInstructor ? undefined : (isObserver ? '__NONE__' : access.effectiveRole),
    isInstructor
  );
  const annotations = AARAnalyticsService.listAnnotations(sessionId);
  const outcomeTelemetry = AARAnalyticsService.getSessionOutcomeTelemetry(sessionId);

  const sessionData = AARAnalyticsService.getSessionData(sessionId);
  const decisions = isInstructor
    ? sessionData.decisions
    : isObserver
      ? []
      : sessionData.decisions.filter((d) => d.role === access.effectiveRole);

  const diagnoses = isInstructor
    ? sessionData.diagnoses
    : isObserver
      ? []
      : sessionData.diagnoses.filter((d) => d.role === access.effectiveRole);

  const messageStats = db.prepare(`
    SELECT
      COUNT(*) as total,
      SUM(CASE WHEN status = 'DROPPED' THEN 1 ELSE 0 END) as dropped,
      SUM(CASE WHEN status = 'JAMMED' THEN 1 ELSE 0 END) as jammed,
      SUM(CASE WHEN status = 'DELIVERED' THEN 1 ELSE 0 END) as delivered,
      SUM(CASE WHEN status = 'EXPIRED' THEN 1 ELSE 0 END) as expired
    FROM messages WHERE session_id = ?
  `).get(sessionId) as { total: number; dropped: number; jammed: number; delivered: number; expired: number };

  const rubric = outcomeTelemetry.scenario?.scoringRubric || {
    processWeights: {
      decisionLatency: 0.15, informationAge: 0.15, paceUsage: 0.1, emconDiscipline: 0.1,
      diagnosisAccuracy: 0.15, coordination: 0.1, situationAwareness: 0.1,
      commandersIntentAlignment: 0.05, sourceVerification: 0.05, contradictionHandling: 0.05,
    },
    outcomeWeights: {
      missionObjectives: 0.4, time: 0.15, casualties: 0.2, fratricide: 0.15, assetLoss: 0.1,
    },
  };
  const scoringEngine = new ScoringEngine(rubric as any);
  const avgProbeScore = situationAwareness.totalProbesAdministered > 0
    ? situationAwareness.overallAccuracyPct / 100
    : 0;
  const currentTick = session ? session.engine.getCurrentTick() : (sessionRow?.current_tick || 0);

  const scoreResult = scoringEngine.computePlayerScore(
    evalRole,
    decisions as any,
    avgProbeScore,
    diagnoses as any,
    outcomeTelemetry.objectivesCompleted,
    outcomeTelemetry.totalObjectives,
    0,
    outcomeTelemetry.casualtyRate,
    Math.max(1, currentTick),
    outcomeTelemetry.paceUsageCount,
    outcomeTelemetry.emconViolations,
    outcomeTelemetry.assetLoss
  );

  const scenarioTitle = session ? session.scenario.name : (sessionRow?.scenario_title || 'Multi-Domain Exercise');

  // Evidence-driven DSSC observations derived directly from telemetry
  const strengths: string[] = [];
  const areasForImprovement: string[] = [];
  if (scoreResult.processScore.diagnosisAccuracy >= 0.7 && diagnoses.length > 0) {
    strengths.push('Accurately diagnosed communications degradation causes against network anomalies.');
  } else if (diagnoses.length > 0) {
    areasForImprovement.push('Review diagnostic correlation between RF/Cyber indicators and link state telemetry.');
  }
  if (outcomeTelemetry.paceUsageCount > 0) {
    strengths.push(`Executed ${outcomeTelemetry.paceUsageCount} PACE channel transition(s) under contested spectrum conditions.`);
  } else if ((messageStats?.dropped || 0) > 0) {
    areasForImprovement.push('Under-utilized PACE alternate/contingency failover channels during primary link dropouts.');
  }
  if (decisions.length > 0 && scoreResult.processScore.decisionLatency >= 0.7) {
    strengths.push('Maintained responsive command cadence when committing operational orders.');
  } else if (decisions.length === 0) {
    areasForImprovement.push('Insufficient operational orders recorded for full process-quality evaluation.');
  }

  const divergenceHistory = session?.divergenceHistory || [];
  const totalDivergenceArea = divergenceHistory.length > 0
    ? Math.round(
        (divergenceHistory.reduce((acc, item) => {
          const vals = Object.values(item.divergenceByRole);
          const avg = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
          return acc + avg;
        }, 0) / divergenceHistory.length) * 1000
      ) / 1000
    : 0;

  let adaptiveTelemetry: any = null;
  let personalizedFeedback: any = null;
  try {
    const adaptCfg = adaptiveManager.ensureSessionConfig(sessionId);
    const allAdaptEvents = adaptiveManager.listSessionAdaptationEvents(sessionId);
    const visibleAdaptEvents = isInstructor
      ? allAdaptEvents
      : allAdaptEvents.filter((e) => e.approvalStatus === 'APPROVED' || e.approvalStatus === 'APPLIED');
    adaptiveTelemetry = {
      enabled: adaptCfg.enabled,
      policyMode: adaptCfg.policyMode,
      policyVersion: adaptCfg.policyVersion,
      baselineLevel: adaptCfg.baselineLevel,
      finalLevel: adaptCfg.currentLevel,
      frozen: adaptCfg.frozen,
      totalProposals: isInstructor
        ? allAdaptEvents.filter((e) => e.actionType === 'STEP_DOWN_SUPPORT' || e.actionType === 'STEP_UP_CHALLENGE').length
        : visibleAdaptEvents.length,
      approvedCount: visibleAdaptEvents.filter((e) => e.approvalStatus === 'APPROVED' || e.approvalStatus === 'APPLIED').length,
      rejectedCount: isInstructor ? allAdaptEvents.filter((e) => e.approvalStatus === 'REJECTED').length : 0,
      history: visibleAdaptEvents,
    };
    personalizedFeedback = adaptiveManager.getPersonalizedFeedback(
      sessionId,
      user,
      isInstructor ? undefined : access.effectiveRole,
      user.preferredLang === 'hi' ? 'hi' : 'en'
    );
  } catch {
    adaptiveTelemetry = null;
    personalizedFeedback = null;
  }

  const attemptCurriculumRow = sessionRow?.curriculum_id
    ? null
    : (db
        .prepare('SELECT curriculum_id, curriculum_version FROM training_attempts WHERE session_id = ? AND curriculum_id IS NOT NULL ORDER BY created_at DESC LIMIT 1')
        .get(sessionId) as { curriculum_id?: string | null; curriculum_version?: number | null } | undefined);
  const curriculumRow = {
    curriculum_id: sessionRow?.curriculum_id ?? attemptCurriculumRow?.curriculum_id ?? null,
    curriculum_version: sessionRow?.curriculum_version ?? attemptCurriculumRow?.curriculum_version ?? null,
  };
  const persistedEventRows = db
    .prepare('SELECT id, tick, event_type FROM sim_events WHERE session_id = ? ORDER BY tick ASC, created_at ASC')
    .all(sessionId) as Array<{ id: string; tick: number; event_type: string }>;
  const eventRangeMinTick = persistedEventRows.length > 0 ? persistedEventRows[0]!.tick : 0;
  const eventRangeMaxTick = persistedEventRows.length > 0 ? persistedEventRows[persistedEventRows.length - 1]!.tick : currentTick;
  const persistedEventsDigest = crypto
    .createHash('sha256')
    .update(JSON.stringify(persistedEventRows))
    .digest('hex');

  const report = {
    schemaVersion: 'ps26248-aar-v2.0',
    sessionId,
    scenarioId: session?.scenario?.id || sessionRow?.scenario_id || 'scenario-default',
    scenarioVersion: session?.scenarioVersion || sessionRow?.scenario_version || 1,
    scenarioTitle,
    classification: isInstructor ? 'RESTRICTED // DSSC DIRECTING STAFF EVALUATION' : 'RESTRICTED // TRAINEE INDIVIDUAL DOSSIER',
    evaluatingAuthority: 'Defence Services Staff College (DSSC), Wellington',
    evaluatorName: sessionRow?.created_by || 'DSSC Directing Staff',
    evaluatedRole: evalRole,
    ticksCompleted: currentTick,
    maxTicks: session?.scenario?.maxDurationTicks || sessionRow?.max_ticks || 600,
    completedAt: sessionRow?.ended_at || new Date().toISOString(),
    provenance: {
      generatedAt: new Date().toISOString(),
      calculationVersion: 'ps26248-aar-eval-v2.1',
      rubricVersion: '2026.1-DSSC-STANDARD',
      scenarioId: session?.scenario?.id || sessionRow?.scenario_id || 'scenario-default',
      scenarioVersion: Number(session?.scenarioVersion || sessionRow?.scenario_version || 1),
      curriculumId: curriculumRow?.curriculum_id || null,
      curriculumVersion: curriculumRow?.curriculum_version ?? null,
      adaptationPolicyVersion: adaptiveTelemetry?.policyVersion || null,
      sourceEventRange: {
        fromTick: eventRangeMinTick,
        toTick: eventRangeMaxTick,
        persistedEventsCount: persistedEventRows.length,
        sessionEventDigestSha256: persistedEventsDigest,
      },
      notesAndAnnotationsSeparated: true,
      aiAssisted: false,
      engineDeterministic: true,
      redactedForRole: !isInstructor,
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
    teamPerformance: isInstructor || isObserver
      ? teamPerformance
      : {
          ...teamPerformance,
          roleComparisons: teamPerformance.roleComparisons.filter((rc) => rc.role === access.effectiveRole),
        },
    communicationReview: isInstructor
      ? communicationReview
      : { ...communicationReview, diagnoses },
    decisionTimeline,
    annotations,
    messageTelemetry: {
      total: messageStats?.total || 0,
      delivered: messageStats?.delivered || 0,
      dropped: messageStats?.dropped || 0,
      jammed: messageStats?.jammed || 0,
      expired: messageStats?.expired || 0,
      deliveryRatePct: messageStats?.total ? Math.round(((messageStats.delivered || 0) / messageStats.total) * 100) : null,
    },
    decisionsCount: decisions.length,
    diagnosesCount: diagnoses.length,
    divergenceHistory: isInstructor ? divergenceHistory : [],
    decisions,
    diagnoses,
    timelineEvents: decisionTimeline,
    dsscAssessment: {
      strengths,
      areasForImprovement,
      recommendation:
        processOutcomeEvaluation.classification === 'INSUFFICIENT_EVIDENCE'
          ? 'Collect additional decisions, diagnoses, and freeze-probe records before issuing formal doctrinal grading.'
          : 'Continue multi-domain exercises emphasizing PACE failover verification and stale-track calibration.',
    },
    adaptiveTelemetry,
    personalizedFeedback,
  };

  if (isInstructor) {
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
        totalDivergenceArea,
        JSON.stringify(report),
        now
      );
      const provDigest = crypto
        .createHash('sha256')
        .update(JSON.stringify(report.provenance))
        .digest('hex');
      db.prepare(`
        INSERT OR REPLACE INTO aar_provenance (
          session_id, aar_id, calculation_version, scenario_id, scenario_version,
          curriculum_id, curriculum_version, adaptation_policy_version, source_event_range,
          provenance_json, digest_sha256, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        sessionId,
        'aar-' + sessionId,
        report.provenance.calculationVersion,
        report.scenarioId,
        report.scenarioVersion,
        report.provenance.curriculumId,
        report.provenance.curriculumVersion,
        report.provenance.adaptationPolicyVersion,
        JSON.stringify(report.provenance.sourceEventRange),
        JSON.stringify(report.provenance),
        provDigest,
        now
      );
    } catch {
      // Do not fail report read if cache write fails
    }
  }

  return report;
}

export const aarRoutes: FastifyPluginAsync = async (fastify) => {
  const ensureNonAdminTacticalAccess = (user: AuthUser, sessionId: string, access: SessionAccessResult, reply: any, req: any): boolean => {
    if (!access.allowed) {
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'CROSS_ROOM_ACCESS_DENIED',
        resourceType: 'AAR',
        resourceId: sessionId,
        sessionId,
        result: 'FAILURE',
        correlationId: req.correlationId,
        classification: 'RESTRICTED',
        details: { reason: access.reason },
      });
      reply.code(403).send({ error: access.reason });
      return false;
    }
    if (access.isAdmin && !access.isMember && !access.isInstructorOrDirector) {
      const reason = 'Least-privilege denial: Administrators oversee audits, retention, backups, and accounts; tactical AAR dossiers require Instructor or session participant membership.';
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'PERMISSION_DENIED',
        resourceType: 'AAR',
        resourceId: sessionId,
        sessionId,
        result: 'FAILURE',
        correlationId: req.correlationId,
        classification: 'RESTRICTED',
        details: { reason },
      });
      reply.code(403).send({ error: reason });
      return false;
    }
    return true;
  };

  // 1. Get or generate role-authorized AAR report (v2.0 with Phase 13 provenance)
  fastify.get('/:sessionId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminTacticalAccess(user, sessionId, access, reply, request)) return;

    const report = buildAuthorizedAarReport(sessionId, user, access);
    if (!report) {
      return reply.code(404).send({ error: 'Session not found and no cached AAR available' });
    }

    auditService.record({
      actorUserId: user.id,
      actorRole: access.effectiveRole,
      action: 'AAR_ACCESSED',
      resourceType: 'AAR',
      resourceId: `aar-${sessionId}`,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'RESTRICTED',
      details: { evaluatedRole: report.evaluatedRole, scenarioVersion: report.scenarioVersion },
    });

    return { report };
  });

  // 2. Decision-Time Information Reconstruction Panel (at exact tick)
  fastify.get('/:sessionId/decision/:decisionId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId, decisionId } = request.params as { sessionId: string; decisionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminTacticalAccess(user, sessionId, access, reply, request)) return;

    const reconstruction = AARAnalyticsService.getDecisionReconstruction(sessionId, decisionId, user);
    if (!reconstruction) {
      return reply.code(404).send({ error: 'Decision not found in session records' });
    }

    const isInstructor = AARAnalyticsService.isInstructor(user);
    if (!isInstructor && reconstruction.role !== access.effectiveRole) {
      auditService.record({
        actorUserId: user.id,
        actorRole: access.effectiveRole,
        action: 'PERMISSION_DENIED',
        resourceType: 'DECISION',
        resourceId: decisionId,
        sessionId,
        result: 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'RESTRICTED',
        details: { attemptedRole: reconstruction.role },
      });
      return reply.code(403).send({ error: 'Security Authorization Denied: Trainees may only reconstruct their own decisions.' });
    }

    return { reconstruction };
  });

  // 3. Individual Trainee Performance Report with 10 Traceable Metrics
  fastify.get('/:sessionId/individual/:role', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId, role } = request.params as { sessionId: string; role: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminTacticalAccess(user, sessionId, access, reply, request)) return;

    const isInstructor = AARAnalyticsService.isInstructor(user);
    if (!isInstructor && (access.effectiveRole === 'OBSERVER' || access.effectiveRole !== role)) {
      auditService.record({
        actorUserId: user.id,
        actorRole: access.effectiveRole,
        action: 'PERMISSION_DENIED',
        resourceType: 'AAR',
        resourceId: sessionId,
        sessionId,
        result: 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'RESTRICTED',
        details: { requestedRole: role },
      });
      return reply.code(403).send({
        error: `Security Authorization Denied: Trainees may only view their assigned role report (${access.effectiveRole}). Access to ${role} is restricted.`,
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

  // 4. Team Performance Analytics
  fastify.get('/:sessionId/team', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) {
      return reply.code(403).send({ error: access.reason });
    }

    const isInstructor = AARAnalyticsService.isInstructor(user);
    const teamAnalytics = AARAnalyticsService.getTeamPerformanceAnalytics(sessionId);
    if (!isInstructor && access.effectiveRole !== 'OBSERVER') {
      teamAnalytics.roleComparisons = teamAnalytics.roleComparisons.filter((r) => r.role === access.effectiveRole);
    }
    return { sessionId, teamAnalytics };
  });

  // 5. Instructor Annotations Endpoints (Role Guarded)
  fastify.get('/:sessionId/annotations', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) {
      return reply.code(403).send({ error: access.reason });
    }

    const { targetType, targetId } = request.query as { targetType?: string; targetId?: string };
    const annotations = AARAnalyticsService.listAnnotations(sessionId, targetType, targetId);
    return { annotations };
  });

  fastify.post('/:sessionId/annotations', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminTacticalAccess(user, sessionId, access, reply, request)) return;
    if (!enforcePermission(user, 'MANAGE_ANNOTATIONS', reply, { sessionId, correlationId: (request as any).correlationId })) return;

    const body = request.body as {
      targetType?: 'SESSION' | 'PARTICIPANT' | 'DECISION';
      targetId?: string;
      tick?: number;
      content?: string;
      tags?: string[];
      recommendation?: string;
    };

    if (!body?.content?.trim() || !body?.targetType) {
      return reply.code(400).send({ error: 'content and targetType are required fields' });
    }

    const annotation = AARAnalyticsService.createAnnotation(sessionId, {
      id: user.id,
      display_name: user.displayName,
      username: user.username,
    }, {
      targetType: body.targetType,
      targetId: body.targetId,
      tick: body.tick,
      content: body.content.trim(),
      tags: body.tags,
      recommendation: body.recommendation?.trim(),
    });

    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'ANNOTATION_CREATED',
      resourceType: 'INSTRUCTOR_ANNOTATION',
      resourceId: annotation.id,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INSTRUCTOR_ONLY',
      details: { targetType: annotation.targetType, tick: annotation.tick },
    });

    return { annotation };
  });

  fastify.put('/:sessionId/annotations/:annotationId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId, annotationId } = request.params as { sessionId: string; annotationId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminTacticalAccess(user, sessionId, access, reply, request)) return;
    if (!enforcePermission(user, 'MANAGE_ANNOTATIONS', reply, { sessionId, resourceId: annotationId, correlationId: (request as any).correlationId })) return;

    const body = request.body as { content?: string; tags?: string[]; recommendation?: string };

    const success = AARAnalyticsService.updateAnnotation(annotationId, user, body, sessionId);
    if (!success) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }

    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'ANNOTATION_UPDATED',
      resourceType: 'INSTRUCTOR_ANNOTATION',
      resourceId: annotationId,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INSTRUCTOR_ONLY',
      details: { note: 'Annotation updated separately from immutable simulation telemetry events.' },
    });

    return { success: true };
  });

  fastify.delete('/:sessionId/annotations/:annotationId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId, annotationId } = request.params as { sessionId: string; annotationId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminTacticalAccess(user, sessionId, access, reply, request)) return;
    if (!enforcePermission(user, 'MANAGE_ANNOTATIONS', reply, { sessionId, resourceId: annotationId, correlationId: (request as any).correlationId })) return;

    const success = AARAnalyticsService.deleteAnnotation(annotationId, sessionId);
    if (!success) {
      return reply.code(404).send({ error: 'Annotation not found' });
    }

    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'ANNOTATION_DELETED',
      resourceType: 'INSTRUCTOR_ANNOTATION',
      resourceId: annotationId,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INSTRUCTOR_ONLY',
    });

    return { success: true };
  });

  // 6. Export AAR Debrief Dossier as CSV (Authorized & Role-Scoped)
  fastify.get('/:sessionId/csv', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminTacticalAccess(user, sessionId, access, reply, request)) return;
    if (!exportRateLimiter.attempt(`${user.id}:export`)) {
      return reply.code(429).send({ error: 'Report export rate limit exceeded. Please wait briefly before downloading again.' });
    }

    const report = buildAuthorizedAarReport(sessionId, user, access);
    if (!report) {
      return reply.code(404).send({ error: 'Session not found for CSV export' });
    }

    auditService.record({
      actorUserId: user.id,
      actorRole: access.effectiveRole,
      action: 'AAR_EXPORTED',
      resourceType: 'AAR',
      resourceId: `aar-${sessionId}`,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'RESTRICTED',
      details: { format: 'CSV', evaluatedRole: report.evaluatedRole, scenarioVersion: report.scenarioVersion },
    });

    const lines: string[] = [];
    lines.push('=== DEFENCE SERVICES STAFF COLLEGE (DSSC) - AFTER ACTION REVIEW DOSSIER ===');
    lines.push(`SESSION ID,${escapeCsv(report.sessionId)}`);
    lines.push(`SCENARIO,${escapeCsv(report.scenarioTitle)}`);
    lines.push(`EVALUATED ROLE,${escapeCsv(report.evaluatedRole)}`);
    lines.push(`COMPLETED TICKS,${report.ticksCompleted} / ${report.maxTicks}`);
    lines.push(`DATE,${escapeCsv(report.completedAt)}`);
    lines.push(`CLASSIFICATION,${escapeCsv(report.classification)}`);
    lines.push(`SCHEMA VERSION,${escapeCsv(report.schemaVersion)}`);
    lines.push(`CALCULATION VERSION,${escapeCsv(report.provenance.calculationVersion)}`);
    lines.push(`SCENARIO VERSION,${report.scenarioVersion}`);
    lines.push(`CURRICULUM VERSION,${report.provenance.curriculumVersion ?? 'N/A'}`);
    lines.push(`ADAPTATION POLICY VERSION,${escapeCsv(report.provenance.adaptationPolicyVersion ?? 'N/A')}`);
    lines.push('');

    lines.push('=== 1. INDIVIDUAL PERFORMANCE METRICS (10 TRACEABLE INDICATORS) ===');
    lines.push('Metric ID,Metric Name,Value,Unit,Numerator,Denominator,Status,Calculation Version,Source Count,Calculation Method,Limitations');
    for (const m of (report.individualMetrics || [])) {
      lines.push(`${escapeCsv(m.metricId)},${escapeCsv(m.name)},${escapeCsv(m.displayValue)},${escapeCsv(m.unit)},${m.numerator ?? 'N/A'},${m.denominator ?? 'N/A'},${escapeCsv(m.status)},${escapeCsv(m.calculationVersion ?? 'ps26248-metrics-v2.1')},${m.sourceRecordCount ?? 0},${escapeCsv(m.calculationMethod)},${escapeCsv(m.limitations)}`);
    }
    lines.push('');

    lines.push('=== 2. PROCESS VERSUS OUTCOME EVALUATION ===');
    lines.push('Classification,Process Score %,Outcome Score %,Justification');
    const pve = report.processOutcomeEvaluation;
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
    lines.push(`Delivery Rate %,${report.messageTelemetry.deliveryRatePct ?? 'UNAVAILABLE'}%`);
    lines.push('');

    lines.push('=== 5. CHRONOLOGICAL OPERATIONAL ORDERS ===');
    lines.push('Tick,Role,Directive Type,Rationale,Confidence %,Info Age (s),Sources Used');
    for (const dec of (report.decisions || [])) {
      lines.push(`${dec.tick},${escapeCsv(dec.role)},${escapeCsv(dec.decisionType)},${escapeCsv(dec.rationale)},${Math.round((dec.confidence || 0) * 100)},${dec.informationAgeSecs ?? 'UNAVAILABLE'},${escapeCsv((dec.sourcesUsed || []).join('; '))}`);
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
    const safeFileId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    reply
      .header('Content-Type', 'text/csv; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="DSSC_AAR_${safeFileId}.csv"`)
      .send(csvContent);
  });

  // 6b. Export AAR Debrief Dossier as JSON with Provenance & SHA-256 Digest
  fastify.get('/:sessionId/json', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminTacticalAccess(user, sessionId, access, reply, request)) return;
    if (!exportRateLimiter.attempt(`${user.id}:export`)) {
      return reply.code(429).send({ error: 'Report export rate limit exceeded. Please wait briefly before downloading again.' });
    }

    const report = buildAuthorizedAarReport(sessionId, user, access);
    if (!report) {
      return reply.code(404).send({ error: 'Session not found for JSON export' });
    }

    const envelope = {
      exportVersion: 'ps26248-export-v1.0',
      classification: report.classification,
      exportedAt: new Date().toISOString(),
      exportedBy: user.id,
      report,
    };
    const exportDigestSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(report))
      .digest('hex');

    auditService.record({
      actorUserId: user.id,
      actorRole: access.effectiveRole,
      action: 'AAR_EXPORTED',
      resourceType: 'AAR',
      resourceId: `aar-${sessionId}`,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'RESTRICTED',
      details: { format: 'JSON', evaluatedRole: report.evaluatedRole, exportDigestSha256 },
    });

    const safeFileId = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
    reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="DSSC_AAR_${safeFileId}.json"`)
      .header('X-PS26248-Classification', 'RESTRICTED')
      .header('X-PS26248-Export-Version', 'ps26248-export-v1.0');
    return { ...envelope, exportDigestSha256 };
  });

  // 7. Print-Ready HTML Dossier (Authorized, Role-Scoped, XSS-Escaped)
  fastify.get('/:sessionId/print', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminTacticalAccess(user, sessionId, access, reply, request)) return;
    if (!exportRateLimiter.attempt(`${user.id}:export`)) {
      return reply.code(429).send({ error: 'Report export rate limit exceeded. Please wait briefly before printing again.' });
    }

    const report = buildAuthorizedAarReport(sessionId, user, access);
    if (!report) {
      return reply.code(404).send({ error: 'Session not found for printable report' });
    }

    auditService.record({
      actorUserId: user.id,
      actorRole: access.effectiveRole,
      action: 'AAR_EXPORTED',
      resourceType: 'AAR',
      resourceId: `aar-${sessionId}`,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'RESTRICTED',
      details: { format: 'PRINT_HTML', evaluatedRole: report.evaluatedRole },
    });

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>DSSC AAR Dossier — ${escapeHtml(report.sessionId)}</title>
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
    <div class="classification">${escapeHtml(report.classification)}</div>
    <div class="title">DEFENCE SERVICES STAFF COLLEGE — AFTER ACTION REVIEW</div>
    <div><strong>EXERCISE SESSION:</strong> ${escapeHtml(report.sessionId)} &nbsp;|&nbsp; <strong>SCENARIO:</strong> ${escapeHtml(report.scenarioTitle)}</div>
    <div><strong>EVALUATING CELL:</strong> Joint Warfare Directing Staff &nbsp;|&nbsp; <strong>COMPLETED TICKS:</strong> ${report.ticksCompleted} / ${report.maxTicks}</div>
    <div><strong>SCHEMA:</strong> ${escapeHtml(report.schemaVersion)} &nbsp;|&nbsp; <strong>CALC:</strong> ${escapeHtml(report.provenance.calculationVersion)} &nbsp;|&nbsp; <strong>SCENARIO v${report.scenarioVersion}</strong> &nbsp;|&nbsp; <strong>CURRICULUM v${report.provenance.curriculumVersion ?? 'N/A'}</strong></div>
    <div><strong>DATE:</strong> ${escapeHtml(report.completedAt)} &nbsp;|&nbsp; <strong>ADAPTIVE POLICY:</strong> ${escapeHtml(report.provenance.adaptationPolicyVersion ?? 'NONE')}</div>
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
    <div><strong>Evaluation Quadrant:</strong> <u>${escapeHtml(report.processOutcomeEvaluation?.classification || 'EVALUATED')}</u></div>
    <div style="margin-top: 6px;"><strong>Justification:</strong> ${escapeHtml(report.processOutcomeEvaluation?.justification || 'Standard evaluation rules applied.')}</div>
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
          <td><strong>${escapeHtml(m.name)}</strong></td>
          <td>${escapeHtml(m.displayValue)}</td>
          <td>${m.numerator !== null ? `${escapeHtml(m.numerator)} / ${escapeHtml(m.denominator)}` : 'N/A'}</td>
          <td><span style="color: ${m.status === 'AVAILABLE' ? '#15803d' : '#b91c1c'}; font-weight: bold;">${escapeHtml(m.status)}</span></td>
          <td>${escapeHtml(m.calculationMethod)}</td>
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
          <td>${escapeHtml(d.role)}</td>
          <td>${escapeHtml(d.decisionType)}</td>
          <td>${Math.round((d.confidence || 0) * 100)}%</td>
          <td>${escapeHtml(d.rationale || 'N/A')}</td>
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
          <td>${escapeHtml(a.authorName)}</td>
          <td>${escapeHtml(a.targetType)}</td>
          <td>${escapeHtml(a.content)} ${a.recommendation ? `<br><em>Rec: ${escapeHtml(a.recommendation)}</em>` : ''}</td>
        </tr>
      `).join('') : '<tr><td colspan="4">No directing staff annotations recorded for this session.</td></tr>'}
    </tbody>
  </table>

  <div style="margin-top: 40px; border-top: 1px solid #888; padding-top: 10px; font-size: 11px; display: flex; justify-content: space-between;">
    <div><strong>Directing Staff Officer:</strong> ${escapeHtml(user.displayName)}</div>
    <div><strong>Signature:</strong> _____________________________</div>
  </div>
</body>
</html>`;

    reply.header('Content-Type', 'text/html; charset=utf-8').send(html);
  });
};
