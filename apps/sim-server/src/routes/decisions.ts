import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { db } from '../db.js';
import type { Decision, PlayerRole } from '@ps26248/schema';

export const decisionRoutes: FastifyPluginAsync = async (fastify) => {
  // Get decisions for a session
  fastify.get('/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const decisions = db.prepare(`
      SELECT * FROM decisions WHERE session_id = ? ORDER BY tick DESC
    `).all(sessionId);
    return { decisions };
  });

  // Submit decision
  fastify.post('/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const body = request.body as {
      role: PlayerRole;
      userId?: string;
      decisionType: string;
      targetEntityId?: string;
      parameters: Record<string, any>;
      rationale: string;
      confidence: number;
      assessedInfoQuality: number;
    };

    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    if (!body?.role || !body?.decisionType || !body?.rationale) {
      return reply.code(400).send({ error: 'role, decisionType, and rationale are required' });
    }

    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : (request.headers['x-auth-token'] as string);
    let resolvedRole = body.role;
    let resolvedUserId = body.userId || 'usr-anonymous';

    if (token) {
      const { authService } = await import('../auth/service.js');
      const verified = authService.verifyToken(token);
      if (verified) {
        resolvedUserId = verified.id;
        // If user is trainee, allow their assigned/default role; if observer, strictly reject
        if (verified.systemRole === 'OBSERVER' || verified.defaultRole === 'OBSERVER') {
          resolvedRole = 'OBSERVER';
        }
      }
    }

    if (resolvedRole === 'OBSERVER' || body.role === 'OBSERVER') {
      return reply.code(403).send({ error: 'Observers have read-only access and cannot issue tactical orders.' });
    }

    const currentTick = session.engine.getCurrentTick();
    const decision: any = {
      id: 'dec-' + Math.random().toString(36).substring(2, 9),
      sessionId,
      tick: currentTick,
      role: resolvedRole,
      authorUserId: resolvedUserId,
      decisionType: body.decisionType as any,
      targetEntityId: body.targetEntityId,
      parameters: body.parameters || {},
      rationale: body.rationale,
      confidence: body.confidence ?? 0.8,
      assessedInfoQuality: body.assessedInfoQuality ?? 0.7,
      createdAt: new Date().toISOString(),
    };

    sessionManager.submitDecision(sessionId, decision);

    return {
      success: true,
      decision,
    };
  });
};
