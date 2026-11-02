import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { db } from '../db.js';
import type { Message } from '@ps26248/schema';

export const messageRoutes: FastifyPluginAsync = async (fastify) => {
  // Get messages for a session and role
  fastify.get('/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const { role } = request.query as { role?: string };

    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const currentTick = session.engine.getCurrentTick();
    let msgs;
    if (role && role !== 'WHITE_CELL_DIRECTOR') {
      msgs = db.prepare(`
        SELECT * FROM messages
        WHERE session_id = ?
          AND (
            ((to_role = ? OR to_role = 'ALL') AND (status != 'PENDING' OR delivered_at_tick <= ?))
            OR from_role = ?
          )
        ORDER BY sent_at_tick DESC LIMIT 100
      `).all(sessionId, role, currentTick, role);
    } else {
      msgs = db.prepare(`
        SELECT * FROM messages
        WHERE session_id = ?
        ORDER BY sent_at_tick DESC LIMIT 100
      `).all(sessionId);
    }

    return { messages: msgs };
  });

  // Transmit degraded tactical radio message
  fastify.post('/:sessionId/send', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const body = request.body as {
      fromRole: string;
      toRole: string;
      content: string;
      domain?: 'LAND' | 'AIR' | 'MARITIME' | 'CYBER' | 'SPACE';
      classification?: 'UNCLASSIFIED' | 'CONFIDENTIAL' | 'SECRET' | 'TOP_SECRET';
    };

    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    if (!body?.fromRole || !body?.toRole || !body?.content) {
      return reply.code(400).send({ error: 'fromRole, toRole, and content are required' });
    }

    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : (request.headers['x-auth-token'] as string);
    let resolvedFromRole = body.fromRole;

    if (token) {
      const { authService } = await import('../auth/service.js');
      const verified = authService.verifyToken(token);
      if (verified && (verified.systemRole === 'OBSERVER' || verified.defaultRole === 'OBSERVER')) {
        resolvedFromRole = 'OBSERVER';
      }
    }

    if (resolvedFromRole === 'OBSERVER' || body.fromRole === 'OBSERVER') {
      return reply.code(403).send({ error: 'Observers have read-only access and cannot transmit messages.' });
    }

    const currentTick = session.engine.getCurrentTick();
    const msgId = 'msg-' + Math.random().toString(36).substring(2, 9);

    const message: any = {
      id: msgId,
      sessionId,
      fromNodeId: body.fromRole,
      toNodeId: body.toRole,
      content: body.content,
      sentAtTick: currentTick,
      domain: body.domain || 'LAND',
      classification: body.classification || 'SECRET',
      status: 'PENDING',
    };

    const result = sessionManager.sendMessage(sessionId, message);

    return {
      success: true,
      messageId: msgId,
      status: result.dropped ? 'DROPPED' : 'TRANSMITTING',
      dropReason: result.dropped ? 'RF_JAMMING' : null,
      estimatedDeliveryTick: result.deliveryTick,
      latencyTicks: result.deliveryTick - currentTick,
    };
  });
};
