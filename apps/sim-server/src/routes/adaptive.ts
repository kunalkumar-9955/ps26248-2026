import type { FastifyPluginAsync } from 'fastify';
import { requireAuth, enforcePermission, resolveSessionAccess } from '../auth/middleware.js';
import { adaptiveManager } from '../adaptive_manager.js';
import { auditService } from '../audit_service.js';
import type {
  AdaptiveDifficultyLevel,
  AdaptiveDifficultyParameters,
  AdaptivePolicyMode,
  AdaptivePolicyThresholds,
  PlayerRole,
} from '@ps26248/schema';

export const adaptiveRoutes: FastifyPluginAsync = async (fastify) => {
  // List built-in documented difficulty presets & rule policy versions
  fastify.get('/policies', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    return {
      difficultyLevels: adaptiveManager.getDifficultyPresets(),
      policyVersions: adaptiveManager.listPolicyVersions(),
      aiEnabled: process.env.AI_ENABLED === 'true',
    };
  });

  // Role-authorized adaptive status, live metrics, rules history & guidance hints for a session
  fastify.get('/:sessionId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const { sessionId } = request.params as { sessionId: string };
    try {
      const state = adaptiveManager.getAuthorizedDashboardState(sessionId, user);
      return state;
    } catch (err: any) {
      const msg = err?.message || 'Unable to load adaptive dashboard';
      const status = msg.includes('UNAUTHORIZED') ? 403 : 404;
      return reply.code(status).send({ error: msg });
    }
  });

  // Update adaptive policy configuration (Instructor / Director / Admin ONLY)
  fastify.put('/:sessionId/config', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_ADAPTIVE', reply)) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });

    const body = (request.body || {}) as {
      enabled?: boolean;
      policyMode?: AdaptivePolicyMode;
      policyVersion?: string;
      minDifficulty?: AdaptiveDifficultyLevel;
      maxDifficulty?: AdaptiveDifficultyLevel;
      customParameters?: Record<string, Partial<AdaptiveDifficultyParameters>>;
      thresholds?: Partial<AdaptivePolicyThresholds>;
    };

    try {
      const config = adaptiveManager.configureSession(sessionId, user, body);
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'ADAPTIVE_CONFIG_UPDATED',
        resourceType: 'SESSION_ADAPTIVE_CONFIG',
        resourceId: sessionId,
        sessionId,
        result: 'SUCCESS',
        correlationId: (request as any).correlationId,
        classification: 'INSTRUCTOR_ONLY',
        details: { enabled: config.enabled, policyMode: config.policyMode, policyVersion: config.policyVersion },
      });
      return { config };
    } catch (err: any) {
      return reply.code(400).send({ error: err?.message || 'Invalid adaptive configuration' });
    }
  });

  // Trigger deterministic rule-based evaluation on real persisted metrics (Instructor / Director / Admin ONLY)
  fastify.post('/:sessionId/evaluate', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_ADAPTIVE', reply)) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });

    const body = (request.body || {}) as { forceBypassCooldown?: boolean };
    const result = adaptiveManager.evaluateSession(sessionId, {
      forceBypassCooldown: Boolean(body.forceBypassCooldown),
    });
    if (result.proposal) {
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'ADAPTATION_PROPOSED',
        resourceType: 'ADAPTATION_EVENT',
        resourceId: result.proposal.id,
        sessionId,
        result: 'SUCCESS',
        correlationId: (request as any).correlationId,
        classification: 'INSTRUCTOR_ONLY',
        details: {
          actionType: result.proposal.actionType,
          previousLevel: result.proposal.previousLevel,
          proposedLevel: result.proposal.proposedLevel,
        },
      });
    }
    return result;
  });

  // Approve or Reject a proposed adaptive transition (Instructor / Director / Admin ONLY)
  fastify.post('/:sessionId/proposals/:eventId/review', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_ADAPTIVE', reply)) return;

    const { sessionId, eventId } = request.params as { sessionId: string; eventId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });

    const body = (request.body || {}) as { decision?: 'APPROVE' | 'REJECT'; notes?: string };
    if (body.decision !== 'APPROVE' && body.decision !== 'REJECT') {
      return reply.code(400).send({ error: "decision must be 'APPROVE' or 'REJECT'" });
    }

    try {
      const result = adaptiveManager.reviewAdaptationProposal(
        sessionId,
        eventId,
        user,
        body.decision,
        body.notes
      );
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: body.decision === 'APPROVE' ? 'ADAPTATION_APPROVED' : 'ADAPTATION_REJECTED',
        resourceType: 'ADAPTATION_EVENT',
        resourceId: eventId,
        sessionId,
        result: 'SUCCESS',
        correlationId: (request as any).correlationId,
        classification: 'INSTRUCTOR_ONLY',
        details: { decision: body.decision, appliedLevel: result?.config?.currentLevel },
      });
      return result;
    } catch (err: any) {
      const msg = err?.message || 'Review failed';
      return reply.code(msg.includes('not found') ? 404 : 400).send({ error: msg });
    }
  });

  // Manual difficulty override (Instructor / Director / Admin ONLY)
  fastify.post('/:sessionId/override', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_ADAPTIVE', reply)) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });

    const body = (request.body || {}) as { targetLevel?: AdaptiveDifficultyLevel; reason?: string };
    if (!body.targetLevel) {
      return reply.code(400).send({ error: 'targetLevel is required' });
    }

    try {
      const result = adaptiveManager.applyManualOverride(sessionId, user, body.targetLevel, body.reason);
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'ADAPTATION_OVERRIDE',
        resourceType: 'SESSION',
        resourceId: sessionId,
        sessionId,
        result: 'SUCCESS',
        correlationId: (request as any).correlationId,
        classification: 'INSTRUCTOR_ONLY',
        details: { targetLevel: body.targetLevel, reason: body.reason },
      });
      return result;
    } catch (err: any) {
      return reply.code(400).send({ error: err?.message || 'Override failed' });
    }
  });

  // Freeze / Unfreeze adaptive transitions (Instructor / Director / Admin ONLY)
  fastify.post('/:sessionId/freeze', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_ADAPTIVE', reply)) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });

    const body = (request.body || {}) as { frozen?: boolean; reason?: string };
    const result = adaptiveManager.setFreeze(sessionId, user, Boolean(body.frozen), body.reason);
    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'ADAPTATION_FROZEN',
      resourceType: 'SESSION',
      resourceId: sessionId,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INSTRUCTOR_ONLY',
      details: { frozen: Boolean(body.frozen), reason: body.reason },
    });
    return result;
  });

  // Reset exercise difficulty back to immutable scenario baseline (Instructor / Director / Admin ONLY)
  fastify.post('/:sessionId/reset', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_ADAPTIVE', reply)) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });

    const body = (request.body || {}) as { reason?: string };
    const result = adaptiveManager.resetToBaseline(sessionId, user, body.reason);
    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'ADAPTATION_RESET',
      resourceType: 'SESSION',
      resourceId: sessionId,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INSTRUCTOR_ONLY',
      details: { reason: body.reason },
    });
    return result;
  });

  // Approve or Reject recommended bounded inject (Instructor / Director / Admin ONLY)
  fastify.post('/:sessionId/recommendations/:recId/review', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_ADAPTIVE', reply)) return;

    const { sessionId, recId } = request.params as { sessionId: string; recId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });

    const body = (request.body || {}) as { decision?: 'APPROVE' | 'REJECT' };
    if (body.decision !== 'APPROVE' && body.decision !== 'REJECT') {
      return reply.code(400).send({ error: "decision must be 'APPROVE' or 'REJECT'" });
    }

    try {
      const recommendation = adaptiveManager.reviewInjectRecommendation(
        sessionId,
        recId,
        user,
        body.decision
      );
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: body.decision === 'APPROVE' ? 'ADAPTIVE_INJECT_APPROVED' : 'ADAPTIVE_INJECT_REJECTED',
        resourceType: 'ADAPTIVE_INJECT_REC',
        resourceId: recId,
        sessionId,
        result: 'SUCCESS',
        correlationId: (request as any).correlationId,
        classification: 'INSTRUCTOR_ONLY',
        details: { decision: body.decision },
      });
      return { recommendation };
    } catch (err: any) {
      const msg = err?.message || 'Unable to process recommendation';
      return reply.code(msg.includes('not found') ? 404 : 400).send({ error: msg });
    }
  });

  // Evidence-backed Personalized Learning Feedback (role-isolated)
  fastify.get('/:sessionId/feedback', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const { sessionId } = request.params as { sessionId: string };
    const query = request.query as { role?: PlayerRole; lang?: 'en' | 'hi' };
    const lang = query?.lang === 'hi' || (!query?.lang && user.preferredLang === 'hi') ? 'hi' : 'en';

    try {
      const feedback = adaptiveManager.getPersonalizedFeedback(sessionId, user, query?.role, lang);
      return { feedback };
    } catch (err: any) {
      const msg = err?.message || 'Unable to compute feedback';
      return reply.code(msg.includes('UNAUTHORIZED') ? 403 : 400).send({ error: msg });
    }
  });
};
