import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { db, getIdempotentRecord, saveIdempotentRecord } from '../db.js';
import { requireAuth, enforcePermission, resolveSessionAccess } from '../auth/middleware.js';
import { apiWriteRateLimiter } from '../auth/crypto.js';
import { auditService } from '../audit_service.js';

function mapQuestionTypeToEndsleyLevel(qType?: string, explicitLevel?: number): number {
  if (explicitLevel && [1, 2, 3].includes(explicitLevel)) return explicitLevel;
  switch ((qType || '').toUpperCase()) {
    case 'POSITION':
    case 'STATUS':
    case 'COMMS':
      return 1; // Perception
    case 'ORDER':
    case 'THREAT':
      return 2; // Comprehension
    case 'FREE_TEXT':
    default:
      return 3; // Projection
  }
}

export const probeRoutes: FastifyPluginAsync = async (fastify) => {
  // Get active freeze probes for the authenticated trainee (per-user response filtering; zero ground truth leak)
  fastify.get('/:sessionId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) {
      return reply.code(403).send({ error: access.reason });
    }
    if (access.isAdmin && !access.isMember && !access.isInstructorOrDirector) {
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'PERMISSION_DENIED',
        resourceType: 'PROBE',
        resourceId: sessionId,
        sessionId,
        result: 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'RESTRICTED',
      });
      return reply.code(403).send({ error: 'Administrators require Instructor or participant assignment to query exercise probes.' });
    }

    const currentTick = session.engine.getCurrentTick();
    const scheduledProbes = session.scenario.probeSchedule || [];

    // Observers and White Cell Directors do not receive trainee freeze prompts
    if (access.effectiveRole === 'OBSERVER' || access.effectiveRole === 'WHITE_CELL_DIRECTOR') {
      return {
        currentTick,
        activeProbes: [],
        ...(access.isInstructorOrDirector ? { allScheduledProbes: scheduledProbes } : {}),
      };
    }

    // Filter out probes THIS specific user has already answered
    const answeredRows = db.prepare(
      'SELECT probe_id FROM probe_responses WHERE session_id = ? AND user_id = ?'
    ).all(sessionId, user.id) as Array<{ probe_id: string }>;
    const answeredProbeIds = new Set(answeredRows.map((r) => r.probe_id));

    const activeProbes = scheduledProbes
      .filter((p) => currentTick >= p.triggerTick && currentTick <= p.triggerTick + 30 && !answeredProbeIds.has(p.id))
      .map((p: any) => {
        const primaryQ = Array.isArray(p.questions) && p.questions.length > 0 ? p.questions[0] : null;
        return {
          id: p.id,
          triggerTick: p.triggerTick,
          label: p.label,
          pauseType: p.pauseType,
          durationSeconds: p.durationSeconds || 30,
          question: primaryQ?.text || p.question || p.label || 'Provide current tactical situation assessment.',
          level: mapQuestionTypeToEndsleyLevel(primaryQ?.type, p.level),
          questions: p.questions || [],
        };
      });

    return {
      currentTick,
      activeProbes,
    };
  });

  // Submit response to SA freeze probe (Trainees only; server-enforced identity & no ground truth leak)
  fastify.post('/:sessionId/respond', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) {
      return reply.code(403).send({ error: access.reason });
    }
    if (access.isAdmin && !access.isMember && !access.isInstructorOrDirector) {
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'PERMISSION_DENIED',
        resourceType: 'PROBE',
        resourceId: sessionId,
        sessionId,
        result: 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'RESTRICTED',
      });
      return reply.code(403).send({ error: 'Administrators require Instructor or participant assignment to query exercise probes.' });
    }
    if (!enforcePermission(user, 'SUBMIT_PROBE', reply, { assignedRole: access.effectiveRole })) return;

    if (!apiWriteRateLimiter.attempt(`${user.id}:${sessionId}:probe`)) {
      return reply.code(429).send({ error: 'Probe submission rate limit exceeded. Wait briefly before retrying.' });
    }

    const body = request.body as {
      clientEventId?: string;
      probeId?: string;
      question?: string;
      level?: number;
      responseText?: string;
      responseTimeMs?: number;
    } | undefined;

    const headerKey = request.headers['x-idempotency-key'];
    const idempotencyKey =
      (typeof body?.clientEventId === 'string' && body.clientEventId.trim()) ||
      (typeof headerKey === 'string' && headerKey.trim()) ||
      null;

    if (idempotencyKey) {
      if (idempotencyKey.length > 128) {
        return reply.code(400).send({ error: 'clientEventId exceeds maximum length of 128 characters' });
      }
      const existingProbe = getIdempotentRecord<any>(sessionId, 'PROBE', idempotencyKey);
      if (existingProbe) {
        return { ...existingProbe, deduplicated: true };
      }
    }

    if (!body?.probeId || !body?.responseText || !body.responseText.trim()) {
      return reply.code(400).send({ error: 'probeId and non-empty responseText are required' });
    }

    // Prevent duplicate response for same user + probe
    const existing = db.prepare(
      'SELECT id FROM probe_responses WHERE session_id = ? AND probe_id = ? AND user_id = ?'
    ).get(sessionId, body.probeId, user.id);
    if (existing) {
      return reply.code(409).send({ error: 'Probe already answered by this officer' });
    }

    const currentTick = session.engine.getCurrentTick();
    const matchedProbe = (session.scenario.probeSchedule || []).find((p: any) => p.id === body.probeId) as any;
    const primaryQ = matchedProbe?.questions?.[0];
    const resolvedQuestion = (body.question || primaryQ?.text || matchedProbe?.label || 'Situational awareness assessment').trim();
    const resolvedLevel = mapQuestionTypeToEndsleyLevel(primaryQ?.type, body.level);

    // Objective evaluation against real ground truth & commGraph
    const entities = session.engine.getGroundTruthEntities();
    const hostileAlive = entities.filter((e: any) => e.side === 'RED' && e.isAlive);
    const links = session.engine.getCommGraph().getAllLinks();
    const degradedLinks = links.filter((l) => l.status !== 'UP' || l.jammingLevel > 0.3);

    const groundTruthSummary =
      `Ground Truth: ${hostileAlive.length} active hostile entities (${hostileAlive.map((e: any) => `${e.displayName}@(${e.position.x},${e.position.y})`).join(', ')}); ` +
      `${degradedLinks.length}/${links.length} links degraded/down.`;

    const answerLower = body.responseText.toLowerCase();
    let score = 0.6;
    if (
      answerLower.includes(String(hostileAlive.length)) ||
      hostileAlive.some((e: any) => answerLower.includes(`${e.position.x}`) && answerLower.includes(`${e.position.y}`)) ||
      (degradedLinks.length > 0 && (answerLower.includes('jam') || answerLower.includes('degrad') || answerLower.includes('down') || answerLower.includes('alternate')))
    ) {
      score = 1.0;
    } else if (body.responseText.trim().length > 15) {
      score = 0.75;
    }

    const responseId = 'prb-resp-' + Math.random().toString(36).substring(2, 9);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO probe_responses (
        id, session_id, probe_id, user_id, role, tick, question,
        level, response_text, response_time_ms, ground_truth_answer, score, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      responseId,
      sessionId,
      body.probeId,
      user.id,
      access.effectiveRole,
      currentTick,
      resolvedQuestion,
      resolvedLevel,
      body.responseText.trim().slice(0, 1000),
      Math.max(100, Math.min(300000, Number(body.responseTimeMs) || 5000)),
      groundTruthSummary,
      score,
      now
    );

    auditService.record({
      actorUserId: user.id,
      actorRole: access.effectiveRole,
      action: 'PROBE_RESPONDED',
      resourceType: 'PROBE',
      resourceId: body.probeId,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'RESTRICTED',
      details: { level: resolvedLevel, tick: currentTick },
    });

    // Do NOT return groundTruthSummary to active trainees!
    const responseObj = {
      success: true,
      score,
    };
    if (idempotencyKey) {
      saveIdempotentRecord(sessionId, 'PROBE', idempotencyKey, user.id, responseObj);
    }
    return responseObj;
  });
};
