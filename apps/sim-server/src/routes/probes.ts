import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { db } from '../db.js';
import type { PlayerRole } from '@ps26248/schema';

export const probeRoutes: FastifyPluginAsync = async (fastify) => {
  // Get active probe or scheduled probes for a session
  fastify.get('/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const currentTick = session.engine.getCurrentTick();
    const scheduledProbes = session.scenario.probeSchedule || [];

    // Query already answered probes for this session
    const answeredRows = db.prepare('SELECT probe_id FROM probe_responses WHERE session_id = ?').all(sessionId) as Array<{ probe_id: string }>;
    const answeredProbeIds = new Set(answeredRows.map((r) => r.probe_id));

    // Find probes that are currently active and not already answered
    const activeProbes = scheduledProbes.filter(
      (p) => currentTick >= p.triggerTick && currentTick <= p.triggerTick + 30 && !answeredProbeIds.has(p.id)
    );

    return {
      currentTick,
      activeProbes,
      allScheduledProbes: scheduledProbes,
    };
  });

  // Submit response to SA probe
  fastify.post('/:sessionId/respond', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const body = request.body as {
      probeId: string;
      userId?: string;
      role: PlayerRole;
      question: string;
      level: number;
      responseText: string;
      responseTimeMs: number;
    };

    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : (request.headers['x-auth-token'] as string);
    let resolvedRole = body.role;
    let resolvedUserId = body.userId || 'usr-anonymous';

    if (token) {
      const { authService } = await import('../auth/service.js');
      const verified = authService.verifyToken(token);
      if (verified) {
        resolvedUserId = verified.id;
        if (verified.systemRole === 'OBSERVER' || verified.defaultRole === 'OBSERVER') {
          resolvedRole = 'OBSERVER';
        }
      }
    }

    if (resolvedRole === 'OBSERVER' || body.role === 'OBSERVER') {
      return reply.code(403).send({ error: 'Observers do not participate in evaluated trainee freeze probes.' });
    }

    const currentTick = session.engine.getCurrentTick();

    // Check ground truth for objective scoring
    const entities = session.engine.getGroundTruthEntities();
    const hostileCount = entities.filter((e: any) => e.side === 'RED' && e.isAlive).length;
    const groundTruthSummary = `Ground Truth: ${hostileCount} active hostile entities, ${entities.length} total tracks.`;

    // Simple objective keyword / count scoring heuristic
    let score = 0.8;
    if (body.responseText.toLowerCase().includes(String(hostileCount))) {
      score = 1.0;
    } else if (body.responseText.trim().length > 10) {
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
      body.userId || 'usr-anonymous',
      body.role,
      currentTick,
      body.question,
      body.level || 1,
      body.responseText,
      body.responseTimeMs || 5000,
      groundTruthSummary,
      score,
      now
    );

    return {
      success: true,
      score,
      groundTruthSummary,
    };
  });
};
