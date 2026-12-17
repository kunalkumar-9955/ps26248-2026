import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { db, getIdempotentRecord, saveIdempotentRecord } from '../db.js';
import { requireAuth, enforcePermission, resolveSessionAccess } from '../auth/middleware.js';
import { messageRateLimiter } from '../auth/crypto.js';
import { PaceTierSchema } from '@ps26248/schema';

export const messageRoutes: FastifyPluginAsync = async (fastify) => {
  // Get messages for a session (strictly filtered by server-verified role & delivery tick)
  fastify.get('/:sessionId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const { role: requestedFilterRole } = request.query as { role?: string };

    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) {
      return reply.code(403).send({ error: access.reason });
    }

    const currentTick = session.engine.getCurrentTick();

    if (access.isAdmin && !access.isMember && !access.isInstructorOrDirector) {
      return reply.code(403).send({ error: 'Administrators require Instructor or session assignment to inspect participant radio messages.' });
    }

    if (access.isInstructorOrDirector) {
      if (requestedFilterRole && requestedFilterRole !== 'WHITE_CELL_DIRECTOR') {
        const msgs = db.prepare(`
          SELECT * FROM messages
          WHERE session_id = ?
            AND (to_role = ? OR to_role = 'ALL' OR from_role = ?)
          ORDER BY sent_at_tick DESC LIMIT 100
        `).all(sessionId, requestedFilterRole, requestedFilterRole);
        return { messages: msgs };
      }
      const msgs = db.prepare('SELECT * FROM messages WHERE session_id = ? ORDER BY sent_at_tick DESC LIMIT 100').all(sessionId);
      return { messages: msgs };
    }

    if (access.effectiveRole === 'OBSERVER') {
      return { messages: [] };
    }

    // Trainees ONLY see their own sent/delivered messages (ignore any client-supplied ?role= override!)
    const msgs = db.prepare(`
      SELECT * FROM messages
      WHERE session_id = ?
        AND (
          ((to_role = ? OR to_role = 'ALL') AND (status != 'PENDING' OR delivered_at_tick <= ?))
          OR from_role = ?
        )
      ORDER BY sent_at_tick DESC LIMIT 100
    `).all(sessionId, access.effectiveRole, currentTick, access.effectiveRole);

    return { messages: msgs };
  });

  // Transmit degraded tactical radio message with server-verified sender role & PACE routing
  fastify.post('/:sessionId/send', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) {
      return reply.code(403).send({ error: access.reason });
    }
    if (!enforcePermission(user, 'SEND_MESSAGE', reply, { assignedRole: access.effectiveRole })) return;

    const body = request.body as {
      clientEventId?: string;
      toRole?: string;
      content?: string;
      paceTier?: 'PRIMARY' | 'ALTERNATE' | 'CONTINGENCY' | 'EMERGENCY';
      domain?: 'LAND' | 'AIR' | 'MARITIME' | 'CYBER' | 'SPACE';
      classification?: 'UNCLASSIFIED' | 'CONFIDENTIAL' | 'SECRET' | 'TOP_SECRET';
      ttlTicks?: number;
      strictPace?: boolean;
    } | undefined;

    if (!messageRateLimiter.attempt(`${user.id}:${sessionId}`)) {
      return reply.code(429).send({ error: 'Transmission rate limit exceeded. Please wait briefly before retrying.' });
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
      const existing = getIdempotentRecord<any>(sessionId, 'MESSAGE', idempotencyKey);
      if (existing) {
        return { ...existing, deduplicated: true };
      }
    }

    if (!body?.toRole || typeof body.toRole !== 'string' || !body?.content || typeof body.content !== 'string' || !body.content.trim()) {
      return reply.code(400).send({ error: 'toRole and non-empty content are required' });
    }
    if (body.content.length > 2000) {
      return reply.code(400).send({ error: 'Message content exceeds 2000 characters' });
    }
    if (body.paceTier && !PaceTierSchema.safeParse(body.paceTier).success) {
      return reply.code(400).send({ error: 'Invalid paceTier' });
    }

    const currentTick = session.engine.getCurrentTick();
    const msgId = 'msg-' + Math.random().toString(36).substring(2, 9);

    const message: any = {
      id: msgId,
      sessionId,
      fromRole: access.effectiveRole,
      fromNodeId: access.effectiveRole,
      toRole: body.toRole,
      toNodeId: body.toRole,
      content: body.content.trim(),
      sentAtTick: currentTick,
      paceTier: body.paceTier || 'PRIMARY',
      domain: body.domain || 'LAND',
      classification: body.classification || 'SECRET',
      ttlTicks: typeof body.ttlTicks === 'number' ? body.ttlTicks : undefined,
      strictPace: Boolean(body.strictPace),
      status: 'PENDING',
    };

    const result = sessionManager.sendMessage(sessionId, message);
    const deliveryStatus = result.dropped
      ? 'DROPPED'
      : result.deliveryTick > currentTick
      ? 'IN_TRANSIT'
      : 'DELIVERED';

    const responseObj = {
      success: true,
      serverAccepted: true,
      tacticalDelivered: !result.dropped && result.deliveryTick <= currentTick,
      messageId: msgId,
      status: deliveryStatus,
      dropReason: result.reason || (result.dropped ? 'RF_JAMMING' : null),
      estimatedDeliveryTick: result.deliveryTick,
      expiresAtTick: result.expiresAtTick ?? null,
      latencyTicks: result.deliveryTick - currentTick,
      paceTierUsed: result.paceTierUsed,
    };

    if (idempotencyKey) {
      saveIdempotentRecord(sessionId, 'MESSAGE', idempotencyKey, user.id, responseObj);
    }

    return responseObj;
  });

  // Acknowledge receipt of a delivered tactical message
  fastify.post('/:sessionId/:messageId/ack', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId, messageId } = request.params as { sessionId: string; messageId: string };
    const access = resolveSessionAccess(user, sessionId);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });
    if (access.effectiveRole === 'OBSERVER' || (access.isAdmin && !access.isMember && !access.isInstructorOrDirector)) {
      return reply.code(403).send({ error: 'Read-only roles cannot acknowledge tactical messages.' });
    }

    const row = db
      .prepare('SELECT id, to_role, status, acknowledged_at FROM messages WHERE id = ? AND session_id = ?')
      .get(messageId, sessionId) as { id: string; to_role: string; status: string; acknowledged_at: string | null } | undefined;

    if (!row) return reply.code(404).send({ error: 'Message not found' });
    if (
      !access.isInstructorOrDirector &&
      row.to_role !== 'ALL' &&
      row.to_role !== access.effectiveRole
    ) {
      return reply.code(403).send({ error: 'Cannot acknowledge message addressed to another station.' });
    }
    if (row.status === 'DROPPED' || row.status === 'EXPIRED') {
      return reply.code(409).send({ error: `Cannot acknowledge message in terminal state: ${row.status}` });
    }

    const ackAt = row.acknowledged_at || new Date().toISOString();
    db.prepare(`
      UPDATE messages
      SET acknowledged_at = COALESCE(acknowledged_at, ?), acknowledged_by = COALESCE(acknowledged_by, ?)
      WHERE id = ? AND session_id = ?
    `).run(ackAt, user.id, messageId, sessionId);

    return {
      success: true,
      messageId,
      acknowledgedAt: ackAt,
      acknowledgedBy: user.id,
    };
  });
};
