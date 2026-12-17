import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { db, getIdempotentRecord, saveIdempotentRecord } from '../db.js';
import { requireAuth, enforcePermission, resolveSessionAccess } from '../auth/middleware.js';
import { decisionRateLimiter } from '../auth/crypto.js';
import { auditService } from '../audit_service.js';

export const decisionRoutes: FastifyPluginAsync = async (fastify) => {
  // Get decisions for a session (role-scoped for trainees, full for instructors)
  fastify.get('/:sessionId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) {
      return reply.code(403).send({ error: access.reason });
    }
    if (access.isAdmin && !access.isMember && !access.isInstructorOrDirector) {
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'PERMISSION_DENIED',
        resourceType: 'DECISION',
        resourceId: sessionId,
        sessionId,
        result: 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'RESTRICTED',
      });
      return reply.code(403).send({ error: 'Administrators require Instructor or session assignment to inspect participant decisions.' });
    }

    if (access.isInstructorOrDirector) {
      const decisions = db.prepare('SELECT * FROM decisions WHERE session_id = ? ORDER BY tick DESC').all(sessionId);
      return { decisions };
    }

    const decisions = db.prepare(
      'SELECT * FROM decisions WHERE session_id = ? AND role = ? ORDER BY tick DESC'
    ).all(sessionId, access.effectiveRole);
    return { decisions };
  });

  // Submit decision (Trainee tactical roles only; server-enforced userId & role)
  fastify.post('/:sessionId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) {
      return reply.code(403).send({ error: access.reason });
    }
    if (!enforcePermission(user, 'SUBMIT_ORDER', reply, { assignedRole: access.effectiveRole })) return;

    const body = request.body as {
      clientEventId?: string;
      decisionType?: string;
      targetEntityId?: string;
      parameters?: Record<string, any>;
      rationale?: string;
      confidence?: number;
      assessedInfoQuality?: number;
    } | undefined;

    if (!decisionRateLimiter.attempt(`${user.id}:${sessionId}`)) {
      return reply.code(429).send({ error: 'Decision submission rate limit exceeded. Please wait briefly before retrying.' });
    }

    const headerKey = request.headers['x-idempotency-key'];
    const idempotencyKey =
      (typeof body?.clientEventId === 'string' && body.clientEventId.trim()) ||
      (typeof headerKey === 'string' && headerKey.trim()) ||
      null;

    if (idempotencyKey) {
      if (idempotencyKey.length > 128) {
        return reply.code(400).send({ error: 'clientEventId exceeds maximum length of 128 characters' });
      }
      const existing = getIdempotentRecord<{ success: true; decision: any }>(sessionId, 'DECISION', idempotencyKey);
      if (existing) {
        return { ...existing, deduplicated: true };
      }
    }

    if (!body?.decisionType || typeof body.decisionType !== 'string' || !body?.rationale || typeof body.rationale !== 'string' || !body.rationale.trim()) {
      return reply.code(400).send({ error: 'decisionType and non-empty rationale are required' });
    }
    if (body.rationale.length > 2000) {
      return reply.code(400).send({ error: 'Rationale exceeds maximum 2000 characters' });
    }

    const confidence = Number(body.confidence ?? 0.8);
    const infoQuality = Number(body.assessedInfoQuality ?? 0.7);
    if (isNaN(confidence) || confidence < 0 || confidence > 1 || isNaN(infoQuality) || infoQuality < 0 || infoQuality > 1) {
      return reply.code(400).send({ error: 'confidence and assessedInfoQuality must be between 0 and 1' });
    }

    const currentTick = session.engine.getCurrentTick();
    const decision: any = {
      id: 'dec-' + Math.random().toString(36).substring(2, 9),
      sessionId,
      tick: currentTick,
      role: access.effectiveRole,
      authorUserId: user.id,
      decisionType: body.decisionType.trim(),
      targetEntityId: body.targetEntityId,
      parameters: body.parameters && typeof body.parameters === 'object' ? body.parameters : {},
      rationale: body.rationale.trim(),
      confidence,
      assessedInfoQuality: infoQuality,
      createdAt: new Date().toISOString(),
    };

    sessionManager.submitDecision(sessionId, decision);

    const responseObj = {
      success: true,
      decision,
    };

    if (idempotencyKey) {
      saveIdempotentRecord(sessionId, 'DECISION', idempotencyKey, user.id, responseObj);
    }

    return responseObj;
  });
};
