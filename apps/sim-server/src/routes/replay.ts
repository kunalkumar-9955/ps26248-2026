import type { FastifyPluginAsync } from 'fastify';
import { replayManager } from '../replay_manager.js';
import { requireAuth, enforcePermission, resolveSessionAccess } from '../auth/middleware.js';
import { replayRateLimiter } from '../auth/crypto.js';
import type { PlayerRole } from '@ps26248/schema';
import { db } from '../db.js';
import { auditService } from '../audit_service.js';

export const replayRoutes: FastifyPluginAsync = async (fastify) => {
  const ensureNonAdminReplayAccess = (user: any, sessionId: string, access: any, reply: any, req: any): boolean => {
    if (!access.allowed) {
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'CROSS_ROOM_ACCESS_DENIED',
        resourceType: 'REPLAY',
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
      const reason = 'Least-privilege denial: Administrators cannot inspect session replay telemetry without Instructor or participant assignment.';
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'PERMISSION_DENIED',
        resourceType: 'REPLAY',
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

  // List sessions accessible to the authenticated officer for historical replay
  fastify.get('/sessions', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const all = replayManager.listReplayableSessions();
    if (user.systemRole === 'INSTRUCTOR' || user.defaultRole === 'WHITE_CELL_DIRECTOR') {
      return { sessions: all };
    }

    const visible = all.filter((s) => {
      const acc = resolveSessionAccess(user, s.id);
      return acc.allowed && !(acc.isAdmin && !acc.isMember && !acc.isInstructorOrDirector);
    });
    return { sessions: visible };
  });

  // Get timeline metadata & markers (strictly role-filtered for trainees)
  fastify.get('/:sessionId/metadata', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminReplayAccess(user, sessionId, access, reply, request)) return;

    if (!replayRateLimiter.attempt(`${user.id}:${sessionId}`)) {
      return reply.code(429).send({ error: 'Replay seek rate limit exceeded. Pause playback briefly.' });
    }

    const metadata = replayManager.getReplayMetadata(sessionId, {
      isDirector: access.isInstructorOrDirector,
      role: access.effectiveRole,
    });
    if (!metadata) {
      return reply.code(404).send({ error: 'Session not found' });
    }
    auditService.record({
      actorUserId: user.id,
      actorRole: access.effectiveRole,
      action: 'REPLAY_ACCESSED',
      resourceType: 'REPLAY_METADATA',
      resourceId: sessionId,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'RESTRICTED',
    });
    return { metadata };
  });

  // Seek to specific historical tick and retrieve authorized state
  fastify.get('/:sessionId/state', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const query = request.query as {
      tick?: string;
      role?: PlayerRole;
    };

    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminReplayAccess(user, sessionId, access, reply, request)) return;

    if (!replayRateLimiter.attempt(`${user.id}:${sessionId}`)) {
      return reply.code(429).send({ error: 'Replay seek rate limit exceeded. Pause playback briefly.' });
    }

    const targetTick = parseInt(query.tick || '0', 10);
    if (isNaN(targetTick) || targetTick < 0) {
      return reply.code(400).send({ error: 'Invalid tick parameter' });
    }

    const requestedRole = (query.role || access.effectiveRole) as PlayerRole;

    try {
      const state = replayManager.seekToTick(sessionId, targetTick, {
        role: requestedRole,
        callerRole: access.effectiveRole,
        isInstructor: access.isInstructorOrDirector,
      });

      if (targetTick % 25 === 0 || targetTick === 0) {
        auditService.record({
          actorUserId: user.id,
          actorRole: access.effectiveRole,
          action: 'REPLAY_ACCESSED',
          resourceType: 'REPLAY_STATE',
          resourceId: sessionId,
          sessionId,
          result: 'SUCCESS',
          correlationId: (request as any).correlationId,
          classification: requestedRole === 'WHITE_CELL_DIRECTOR' ? 'INSTRUCTOR_ONLY' : 'RESTRICTED',
          details: { tick: targetTick, requestedRole },
        });
      }

      return { state };
    } catch (err: any) {
      if (err.message?.includes('UNAUTHORIZED')) {
        auditService.record({
          actorUserId: user.id,
          actorRole: access.effectiveRole,
          action: 'PERMISSION_DENIED',
          resourceType: 'REPLAY_STATE',
          resourceId: sessionId,
          sessionId,
          result: 'FAILURE',
          correlationId: (request as any).correlationId,
          classification: 'INSTRUCTOR_ONLY',
          details: { attemptedRole: requestedRole, tick: targetTick },
        });
        return reply.code(403).send({ error: err.message });
      }
      if (err.message?.includes('Session not found')) {
        return reply.code(404).send({ error: 'Session not found' });
      }
      return reply.code(500).send({ error: 'Replay state reconstruction failed' });
    }
  });

  // Get raw historical event log (White Cell Director / Instructor only — contains ground truth events)
  fastify.get('/:sessionId/events', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!ensureNonAdminReplayAccess(user, sessionId, access, reply, request)) return;

    if (!replayRateLimiter.attempt(`${user.id}:${sessionId}`)) {
      return reply.code(429).send({ error: 'Replay seek rate limit exceeded. Pause playback briefly.' });
    }
    if (!enforcePermission(user, 'VIEW_REPLAY_EVENTS', reply, { assignedRole: access.effectiveRole, sessionId, correlationId: (request as any).correlationId })) return;

    auditService.record({
      actorUserId: user.id,
      actorRole: access.effectiveRole,
      action: 'REPLAY_ACCESSED',
      resourceType: 'REPLAY_EVENTS',
      resourceId: sessionId,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INSTRUCTOR_ONLY',
    });

    const { upToTick } = request.query as { upToTick?: string };

    let events: any[];
    if (upToTick !== undefined) {
      const tickNum = parseInt(upToTick, 10);
      if (isNaN(tickNum) || tickNum < 0) {
        return reply.code(400).send({ error: 'Invalid upToTick parameter' });
      }
      events = db.prepare(`
        SELECT id, tick, event_type, real_timestamp, actor_id, target_id, payload_json, is_replay
        FROM sim_events
        WHERE session_id = ? AND tick <= ?
        ORDER BY tick ASC, created_at ASC
      `).all(sessionId, tickNum);
    } else {
      events = db.prepare(`
        SELECT id, tick, event_type, real_timestamp, actor_id, target_id, payload_json, is_replay
        FROM sim_events
        WHERE session_id = ?
        ORDER BY tick ASC, created_at ASC
      `).all(sessionId);
    }

    return {
      events: events.map((e) => ({
        ...e,
        payload: JSON.parse(e.payload_json || '{}'),
      })),
    };
  });
};
