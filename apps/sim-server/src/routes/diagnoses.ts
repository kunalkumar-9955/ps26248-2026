import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { db } from '../db.js';
import type { PlayerRole } from '@ps26248/schema';

export const diagnosisRoutes: FastifyPluginAsync = async (fastify) => {
  // Get diagnoses for a session
  fastify.get('/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const diagnoses = db.prepare(`
      SELECT * FROM diagnoses WHERE session_id = ? ORDER BY tick DESC
    `).all(sessionId);
    return { diagnoses };
  });

  // Submit diagnosis
  fastify.post('/:sessionId', async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    const body = request.body as {
      role: PlayerRole;
      userId?: string;
      suspectedCause: 'EW_JAMMING' | 'CYBER_ATTACK' | 'PHYSICAL_DAMAGE' | 'WEATHER_ATMOSPHERIC';
      affectedSystems: string[];
      evidenceText: string;
      remediationAttempted: string;
    };

    const session = sessionManager.getSession(sessionId);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    if (!body?.role || !body?.suspectedCause || !body?.evidenceText) {
      return reply.code(400).send({ error: 'role, suspectedCause, and evidenceText are required' });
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
        if (verified.systemRole === 'OBSERVER' || verified.defaultRole === 'OBSERVER') {
          resolvedRole = 'OBSERVER';
        }
      }
    }

    if (resolvedRole === 'OBSERVER' || body.role === 'OBSERVER') {
      return reply.code(403).send({ error: 'Observers do not participate in evaluated outage diagnoses.' });
    }

    const currentTick = session.engine.getCurrentTick();

    // Check scenario injects and active link degradation
    const activeInjects = session.scenario.injects || [];
    const hasJamming = activeInjects.some((inj: any) => inj.type === 'EW_JAMMING' || inj.type === 'JAM' || inj.type === 'JAM_BURST');
    const hasCyber = activeInjects.some((inj: any) => inj.type === 'CYBER_ATTACK' || inj.type === 'CYBER' || inj.type === 'CYBER_COMPROMISE');
    const hasWeather = activeInjects.some((inj: any) => inj.type === 'WEATHER_EVENT');

    let isCorrect = false;
    let feedback = '';

    if (body.suspectedCause === 'EW_JAMMING' && hasJamming) {
      isCorrect = true;
      feedback = 'CORRECT: Electronic Warfare directional/barrage jamming detected across VHF/UHF tactical frequencies.';
    } else if (body.suspectedCause === 'CYBER_ATTACK' && hasCyber) {
      isCorrect = true;
      feedback = 'CORRECT: Cyber payload / tactical network intrusion active, injecting false telemetry.';
    } else if (body.suspectedCause === 'WEATHER_ATMOSPHERIC' && hasWeather) {
      isCorrect = true;
      feedback = 'CORRECT: Heavy dust storm / atmospheric scintillation degrading tropospheric scatter links.';
    } else {
      isCorrect = false;
      feedback = `INCORRECT / PARTIAL: Trainee assessed ${body.suspectedCause}, but ground telemetry shows alternative causal factors.`;
    }

    const diagnosisId = 'diag-' + Math.random().toString(36).substring(2, 9);
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO diagnoses (
        id, session_id, user_id, role, tick, suspected_cause,
        affected_systems_json, evidence_text, remediation_attempted,
        is_correct, feedback_text, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      diagnosisId,
      sessionId,
      body.userId || 'usr-anonymous',
      body.role,
      currentTick,
      body.suspectedCause,
      JSON.stringify(body.affectedSystems || []),
      body.evidenceText,
      body.remediationAttempted || 'Frequency hopping / alt channel',
      isCorrect ? 1 : 0,
      feedback,
      now
    );

    return {
      success: true,
      diagnosisId,
      isCorrect,
      feedback,
      tick: currentTick,
    };
  });
};
