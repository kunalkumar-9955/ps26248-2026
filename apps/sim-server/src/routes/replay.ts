import type { FastifyPluginAsync } from 'fastify';
import { replayManager } from '../replay_manager.js';
import { authService } from '../auth/service.js';
import type { PlayerRole } from '@ps26248/schema';
import { db } from '../db.js';

export const replayRoutes: FastifyPluginAsync = async (fastify) => {
  // List all sessions available for historical replay
  fastify.get('/sessions', async () => {
    const sessions = replayManager.listReplayableSessions();
    return { sessions };
  });

  // Get timeline metadata & markers (decisions, injects, probes, messages)
  fastify.get('/:sessionId/metadata', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const metadata = replayManager.getReplayMetadata(sessionId);
    if (!metadata) {
      return reply.code(404).send({ error: 'Session not found' });
    }
    return { metadata };
  });

  // Seek to specific historical tick and retrieve authorized state
  fastify.get('/:sessionId/state', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const query = request.query as {
      tick?: string;
      role?: PlayerRole;
      callerRole?: string;
    };

    const targetTick = parseInt(query.tick || '0', 10);
    if (isNaN(targetTick) || targetTick < 0) {
      return reply.code(400).send({ error: 'Invalid tick parameter' });
    }

    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : (request.headers['x-auth-token'] as string);
    let callerRole: string = 'OBSERVER';

    if (token) {
      const verifiedUser = authService.verifyToken(token);
      if (verifiedUser) {
        callerRole = verifiedUser.defaultRole;
      }
    }

    const requestedRole = (query.role || callerRole) as PlayerRole;

    try {
      const state = replayManager.seekToTick(sessionId, targetTick, {
        role: requestedRole,
        callerRole,
      });

      return { state };
    } catch (err: any) {
      if (err.message?.includes('UNAUTHORIZED')) {
        return reply.code(403).send({ error: err.message });
      }
      if (err.message?.includes('Session not found')) {
        return reply.code(404).send({ error: 'Session not found' });
      }
      return reply.code(500).send({ error: err.message });
    }
  });

  // Get historical event log for a session up to a specific tick
  fastify.get('/:sessionId/events', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const { upToTick } = request.query as { upToTick?: string };

    let events: any[];
    if (upToTick !== undefined) {
      const tickNum = parseInt(upToTick, 10);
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
