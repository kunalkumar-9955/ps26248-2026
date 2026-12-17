import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { db, getIdempotentRecord, saveIdempotentRecord } from '../db.js';
import { requireAuth, enforcePermission, resolveSessionAccess } from '../auth/middleware.js';
import { apiWriteRateLimiter } from '../auth/crypto.js';
import { auditService } from '../audit_service.js';

export const diagnosisRoutes: FastifyPluginAsync = async (fastify) => {
  // Get diagnoses for a session (role-scoped for trainees, full for instructors)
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
        resourceType: 'DIAGNOSIS',
        resourceId: sessionId,
        sessionId,
        result: 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'RESTRICTED',
      });
      return reply.code(403).send({ error: 'Administrators require Instructor or session assignment to inspect participant diagnoses.' });
    }

    if (access.isInstructorOrDirector) {
      const diagnoses = db.prepare('SELECT * FROM diagnoses WHERE session_id = ? ORDER BY tick DESC').all(sessionId);
      return { diagnoses };
    }

    const diagnoses = db.prepare(
      'SELECT * FROM diagnoses WHERE session_id = ? AND role = ? ORDER BY tick DESC'
    ).all(sessionId, access.effectiveRole);
    return { diagnoses };
  });

  // Submit diagnosis (Trainees only; evaluated against scenario + live runtime injects + live commGraph)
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
    if (!enforcePermission(user, 'SUBMIT_DIAGNOSIS', reply, { assignedRole: access.effectiveRole })) return;

    if (!apiWriteRateLimiter.attempt(`${user.id}:${sessionId}:diag`)) {
      return reply.code(429).send({ error: 'Diagnosis submission rate limit exceeded. Wait briefly before retrying.' });
    }

    const body = request.body as {
      clientEventId?: string;
      suspectedCause?: 'EW_JAMMING' | 'CYBER_ATTACK' | 'PHYSICAL_DAMAGE' | 'WEATHER_ATMOSPHERIC';
      affectedSystems?: string[];
      evidenceText?: string;
      remediationAttempted?: string;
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
      const existingDiag = getIdempotentRecord<any>(sessionId, 'DIAGNOSIS', idempotencyKey);
      if (existingDiag) {
        return { ...existingDiag, deduplicated: true };
      }
    }

    const validCauses = new Set(['EW_JAMMING', 'CYBER_ATTACK', 'PHYSICAL_DAMAGE', 'WEATHER_ATMOSPHERIC']);
    if (!body?.suspectedCause || !validCauses.has(body.suspectedCause) || !body?.evidenceText?.trim()) {
      return reply.code(400).send({ error: 'Valid suspectedCause and non-empty evidenceText are required' });
    }

    const currentTick = session.engine.getCurrentTick();

    // Check BOTH scheduled scenario injects (triggered or <= currentTick) AND runtime White Cell injects in DB + live commGraph
    const scenarioInjects = (session.scenario.injects || []).filter((inj: any) => inj.triggered || inj.triggerTick <= currentTick);
    const runtimeInjects = db.prepare(
      'SELECT type, trigger_tick FROM injects WHERE session_id = ? AND trigger_tick <= ?'
    ).all(sessionId, currentTick) as Array<{ type: string; trigger_tick: number }>;

    const allActiveInjectTypes = new Set([
      ...scenarioInjects.map((i: any) => i.type),
      ...runtimeInjects.map((i) => i.type),
    ]);
    const liveLinks = session.engine.getCommGraph().getAllLinks();

    const hasJamming =
      allActiveInjectTypes.has('EW_JAMMING') ||
      allActiveInjectTypes.has('JAM') ||
      allActiveInjectTypes.has('JAM_BURST') ||
      (session.scenario.degradationProfile?.jammingLevel ?? 0) >= 0.3 ||
      liveLinks.some((l) => (l.jammingLevel ?? 0) >= 0.3);

    const hasCyber =
      allActiveInjectTypes.has('CYBER_ATTACK') ||
      allActiveInjectTypes.has('CYBER') ||
      allActiveInjectTypes.has('CYBER_COMPROMISE') ||
      allActiveInjectTypes.has('SPOOF') ||
      allActiveInjectTypes.has('FALSE_ISR') ||
      Boolean(session.scenario.degradationProfile?.cyberCompromised) ||
      liveLinks.some((l) => Boolean(l.cyberCompromised));

    const hasPhysicalDamage =
      allActiveInjectTypes.has('COMM_FAILURE') ||
      allActiveInjectTypes.has('COMM_JAM') ||
      allActiveInjectTypes.has('PACE_FAILURE') ||
      liveLinks.some((l) => l.status === 'DOWN');

    const hasWeather =
      allActiveInjectTypes.has('WEATHER_EVENT') ||
      allActiveInjectTypes.has('WEATHER');

    let isCorrect = false;
    let feedback = '';

    if (body.suspectedCause === 'EW_JAMMING' && hasJamming) {
      isCorrect = true;
      feedback = 'CORRECT: Electronic Warfare directional/barrage jamming detected across VHF/UHF tactical frequencies.';
    } else if (body.suspectedCause === 'CYBER_ATTACK' && hasCyber) {
      isCorrect = true;
      feedback = 'CORRECT: Cyber payload / tactical network intrusion active, injecting spoofed or tampered telemetry.';
    } else if (body.suspectedCause === 'PHYSICAL_DAMAGE' && hasPhysicalDamage) {
      isCorrect = true;
      feedback = 'CORRECT: Physical trunk/relay outage or severe hardware channel loss identified.';
    } else if (body.suspectedCause === 'WEATHER_ATMOSPHERIC' && hasWeather) {
      isCorrect = true;
      feedback = 'CORRECT: Heavy dust storm / atmospheric scintillation degrading tropospheric scatter links.';
    } else {
      isCorrect = false;
      feedback = `INCORRECT / PARTIAL: Trainee assessed ${body.suspectedCause}, which does not match active degradation signatures.`;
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
      user.id,
      access.effectiveRole,
      currentTick,
      body.suspectedCause,
      JSON.stringify(Array.isArray(body.affectedSystems) ? body.affectedSystems : []),
      body.evidenceText.trim().slice(0, 2000),
      (body.remediationAttempted || 'Frequency hopping / alt channel').trim().slice(0, 500),
      isCorrect ? 1 : 0,
      feedback,
      now
    );

    auditService.record({
      actorUserId: user.id,
      actorRole: access.effectiveRole,
      action: 'DIAGNOSIS_SUBMITTED',
      resourceType: 'DIAGNOSIS',
      resourceId: diagnosisId,
      sessionId,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'RESTRICTED',
      details: { suspectedCause: body.suspectedCause, isCorrect, tick: currentTick },
    });

    const responseObj = {
      success: true,
      diagnosisId,
      isCorrect,
      feedback,
      tick: currentTick,
    };
    if (idempotencyKey) {
      saveIdempotentRecord(sessionId, 'DIAGNOSIS', idempotencyKey, user.id, responseObj);
    }
    return responseObj;
  });
};
