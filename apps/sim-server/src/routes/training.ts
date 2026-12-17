import crypto from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { requireAuth, enforcePermission } from '../auth/middleware.js';
import { trainingManager } from '../training_manager.js';
import { auditService } from '../audit_service.js';
import { exportRateLimiter } from '../auth/crypto.js';

function resolveRequestedLang(queryLang: string | undefined, userPref: 'en' | 'hi' | undefined): 'en' | 'hi' {
  if (queryLang === 'hi') return 'hi';
  if (queryLang === 'en') return 'en';
  return userPref === 'hi' ? 'hi' : 'en';
}

export const trainingRoutes: FastifyPluginAsync = async (fastify) => {
  // ── 1. Training Exercises & 6 Ready-to-Use Scenario Packs ───────────────────
  fastify.get('/exercises', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const query = request.query as {
      search?: string;
      domain?: string;
      difficulty?: string;
      packsOnly?: string;
      lang?: string;
    };

    const callerIsStaff =
      user.systemRole === 'INSTRUCTOR' ||
      user.defaultRole === 'WHITE_CELL_DIRECTOR';

    const lang = resolveRequestedLang(query?.lang, user.preferredLang);

    const exercises = trainingManager.listExercises({
      search: query?.search,
      domain: query?.domain,
      difficulty: query?.difficulty,
      packsOnly: query?.packsOnly === 'true',
      callerIsStaff,
      lang,
    });

    return { exercises };
  });

  fastify.get('/exercises/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const query = request.query as { lang?: string };
    const callerIsStaff =
      user.systemRole === 'INSTRUCTOR' ||
      user.defaultRole === 'WHITE_CELL_DIRECTOR';

    const exercise = trainingManager.getExercise(id, callerIsStaff, resolveRequestedLang(query?.lang, user.preferredLang));
    if (!exercise) {
      return reply.code(404).send({ error: 'Training exercise not found' });
    }
    return { exercise };
  });

  fastify.post('/exercises', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_CURRICULUM', reply)) return;

    try {
      const created = trainingManager.createExercise(user, request.body as any);
      return { exercise: created };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // ── 2. Instructor Curriculums & Immutable Versioning ────────────────────────
  fastify.get('/curriculums', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const query = request.query as {
      status?: string;
      search?: string;
      domain?: string;
      difficulty?: string;
      lang?: string;
    };

    const callerIsStaff =
      user.systemRole === 'INSTRUCTOR' ||
      user.defaultRole === 'WHITE_CELL_DIRECTOR';

    const curriculums = trainingManager.listCurriculums({
      status: query?.status,
      search: query?.search,
      domain: query?.domain,
      difficulty: query?.difficulty,
      callerIsStaff,
      lang: resolveRequestedLang(query?.lang, user.preferredLang),
    });

    return { curriculums };
  });

  fastify.get('/curriculums/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const query = request.query as { version?: string; lang?: string };
    const parsedVersion = query?.version ? parseInt(query.version, 10) : undefined;
    if (query?.version && (parsedVersion === undefined || isNaN(parsedVersion) || parsedVersion < 1)) {
      return reply.code(400).send({ error: 'Invalid version parameter' });
    }

    const callerIsStaff =
      user.systemRole === 'INSTRUCTOR' ||
      user.defaultRole === 'WHITE_CELL_DIRECTOR';

    const curriculum = trainingManager.getCurriculum(id, {
      version: parsedVersion,
      callerIsStaff,
      lang: resolveRequestedLang(query?.lang, user.preferredLang),
    });
    if (!curriculum) {
      return reply.code(404).send({ error: 'Curriculum or published version not found' });
    }
    return { curriculum };
  });

  fastify.post('/curriculums', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_CURRICULUM', reply)) return;

    try {
      const curriculum = trainingManager.createCurriculum(user, request.body as any);
      return { curriculum };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  fastify.put('/curriculums/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_CURRICULUM', reply)) return;

    const { id } = request.params as { id: string };
    try {
      const curriculum = trainingManager.updateCurriculum(id, user, request.body as any);
      return { curriculum };
    } catch (err: any) {
      const status = err.message?.includes('not found') ? 404 : err.message?.includes('Only the authoring') ? 403 : 400;
      return reply.code(status).send({ error: err.message });
    }
  });

  // Explicitly forbid altering published curriculum snapshots
  fastify.put('/curriculums/:id/versions/:version', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    return reply.code(403).send({
      error: 'Published curriculum version snapshots are strictly immutable. Edit the working draft to create a new version.',
    });
  });

  fastify.post('/curriculums/:id/publish', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_CURRICULUM', reply)) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { changeNotes?: string };
    try {
      const result = trainingManager.publishCurriculum(id, user, body.changeNotes);
      return result;
    } catch (err: any) {
      const status = err.message?.includes('not found') ? 404 : 400;
      return reply.code(status).send({ error: err.message });
    }
  });

  fastify.post('/curriculums/:id/duplicate', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_CURRICULUM', reply)) return;

    const { id } = request.params as { id: string };
    const body = (request.body || {}) as { title?: string };
    try {
      const curriculum = trainingManager.duplicateCurriculum(id, user, body.title);
      return { curriculum };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  fastify.post('/curriculums/:id/archive', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_CURRICULUM', reply)) return;

    const { id } = request.params as { id: string };
    try {
      const curriculum = trainingManager.archiveCurriculum(id, user);
      return { curriculum };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  fastify.post('/curriculums/:id/restore', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_CURRICULUM', reply)) return;

    const { id } = request.params as { id: string };
    try {
      const curriculum = trainingManager.restoreCurriculum(id, user);
      return { curriculum };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // ── 3. Role-Specific Pre-Exercise Briefing ──────────────────────────────────
  fastify.get('/briefing/:targetId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { targetId } = request.params as { targetId: string };
    const query = request.query as { sessionId?: string; roomId?: string; lang?: string };

    try {
      const briefing = trainingManager.getRoleBriefing(targetId, user, {
        sessionId: query?.sessionId,
        roomId: query?.roomId,
        lang: resolveRequestedLang(query?.lang, user.preferredLang),
      });
      return { briefing };
    } catch (err: any) {
      const msg = err?.message || 'Unable to resolve briefing';
      const status = msg.includes('UNAUTHORIZED') ? 403 : msg.includes('not found') ? 404 : 400;
      return reply.code(status).send({ error: msg });
    }
  });

  // ── 4. Disposable Scenario Validation & Preview (Instructors / Admins) ──────
  fastify.post('/preview', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_CURRICULUM', reply)) return;

    const body = (request.body || {}) as {
      scenarioId?: string;
      scenario?: any;
      exerciseId?: string;
      seed?: string;
      ticks?: number;
    };

    try {
      const result = trainingManager.validateAndPreview(body);
      return result;
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // ── 5. Post-Exercise Assessment, Objective Evidence & Review ────────────────
  fastify.get('/assessment/:sessionId', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { sessionId } = request.params as { sessionId: string };
    const query = request.query as { lang?: string };
    try {
      const assessment = trainingManager.getAssessment(
        sessionId,
        user,
        resolveRequestedLang(query?.lang, user.preferredLang)
      );
      if (!assessment) {
        return reply.code(404).send({ error: 'Session assessment not found' });
      }
      return { assessment };
    } catch (err: any) {
      const status = err.message?.includes('UNAUTHORIZED') ? 403 : 400;
      return reply.code(status).send({ error: err.message });
    }
  });

  fastify.put('/attempts/:attemptId/review', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'REVIEW_TRAINING', reply)) return;

    const { attemptId } = request.params as { attemptId: string };
    const body = request.body as {
      feedback?: string;
      readinessStatus?: 'QUALIFIED' | 'QUALIFIED_WITH_NOTES' | 'REMEDIATION_REQUIRED';
    };

    if (!body?.feedback?.trim() || !body?.readinessStatus) {
      return reply.code(400).send({ error: 'feedback and readinessStatus are required' });
    }

    try {
      const review = trainingManager.submitInstructorReview(attemptId, user, {
        feedback: body.feedback,
        readinessStatus: body.readinessStatus,
      });
      return { review };
    } catch (err: any) {
      const status = err.message?.includes('not found') ? 404 : 400;
      return reply.code(status).send({ error: err.message });
    }
  });

  fastify.put('/attempts/:attemptId/reflection', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { attemptId } = request.params as { attemptId: string };
    const body = request.body as { reflections?: Record<string, string> };
    if (!body?.reflections || typeof body.reflections !== 'object') {
      return reply.code(400).send({ error: 'reflections object is required' });
    }

    try {
      const reflections = trainingManager.submitReflection(attemptId, user, body.reflections);
      return { reflections };
    } catch (err: any) {
      const msg = err?.message || 'Unable to save reflections';
      const status = msg.includes('UNAUTHORIZED') ? 403 : msg.includes('not found') ? 404 : 400;
      return reply.code(status).send({ error: msg });
    }
  });

  // ── 6. Training History & Cross-Version Attempt Comparison ──────────────────
  fastify.get('/history', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const query = request.query as { userId?: string };
    try {
      const history = trainingManager.getTrainingHistory(user, query?.userId);
      return { history };
    } catch (err: any) {
      const status = err.message?.includes('UNAUTHORIZED') ? 403 : 400;
      return reply.code(status).send({ error: err.message });
    }
  });

  fastify.get('/history/compare', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const query = request.query as { attemptA?: string; attemptB?: string };
    if (!query?.attemptA || !query?.attemptB) {
      return reply.code(400).send({ error: 'attemptA and attemptB query parameters are required' });
    }

    try {
      const comparison = trainingManager.compareAttempts(query.attemptA, query.attemptB, user);
      return { comparison };
    } catch (err: any) {
      const msg = err?.message || 'Comparison failed';
      const status = msg.includes('UNAUTHORIZED') ? 403 : msg.includes('not found') ? 404 : 400;
      return reply.code(status).send({ error: msg });
    }
  });

  // ── 7. Versioned Curriculum & Authorized Training History Exports ───────────
  fastify.get('/curriculums/:id/export', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!exportRateLimiter.attempt(`${user.id}:export`)) {
      return reply.code(429).send({ error: 'Export rate limit exceeded. Please wait briefly before retrying.' });
    }

    const { id } = request.params as { id: string };
    const query = request.query as { version?: string; lang?: string };
    const parsedVersion = query?.version ? parseInt(query.version, 10) : undefined;
    const callerIsInstructor = user.systemRole === 'INSTRUCTOR' || user.defaultRole === 'WHITE_CELL_DIRECTOR';

    const curriculum = trainingManager.getCurriculum(id, {
      version: parsedVersion,
      callerIsStaff: callerIsInstructor,
      lang: resolveRequestedLang(query?.lang, user.preferredLang),
    });
    if (!curriculum) {
      return reply.code(404).send({ error: 'Curriculum version not found' });
    }

    const envelope = {
      exportVersion: 'ps26248-export-v1.0',
      classification: callerIsInstructor ? 'RESTRICTED // INSTRUCTOR CURRICULUM' : 'INTERNAL // TRAINING SYLLABUS',
      exportedAt: new Date().toISOString(),
      exportedBy: user.id,
      curriculum,
    };
    const exportDigestSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(curriculum))
      .digest('hex');

    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'CURRICULUM_EXPORTED',
      resourceType: 'CURRICULUM',
      resourceId: id,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: callerIsInstructor ? 'RESTRICTED' : 'INTERNAL',
      details: { version: curriculum.currentVersion, exportDigestSha256 },
    });

    const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
    reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="DSSC_CURRICULUM_${safeId}.json"`)
      .header('X-PS26248-Classification', callerIsInstructor ? 'RESTRICTED' : 'INTERNAL')
      .header('X-PS26248-Export-Version', 'ps26248-export-v1.0');
    return { ...envelope, exportDigestSha256 };
  });

  fastify.get('/history/export', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!exportRateLimiter.attempt(`${user.id}:export`)) {
      return reply.code(429).send({ error: 'Export rate limit exceeded. Please wait briefly before retrying.' });
    }

    const query = request.query as { userId?: string };
    try {
      const history = trainingManager.getTrainingHistory(user, query?.userId);
      const exportDigestSha256 = crypto
        .createHash('sha256')
        .update(JSON.stringify(history))
        .digest('hex');

      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'TRAINING_HISTORY_EXPORTED',
        resourceType: 'TRAINING_HISTORY',
        resourceId: query?.userId || user.id,
        result: 'SUCCESS',
        correlationId: (request as any).correlationId,
        classification: 'RESTRICTED',
        details: { targetUserId: query?.userId || user.id, exportDigestSha256 },
      });

      const safeUser = (query?.userId || user.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="DSSC_TRAINING_HISTORY_${safeUser}.json"`)
        .header('X-PS26248-Classification', 'RESTRICTED')
        .header('X-PS26248-Export-Version', 'ps26248-export-v1.0');

      return {
        exportVersion: 'ps26248-export-v1.0',
        classification: 'RESTRICTED // AUTHORIZED TRAINING HISTORY',
        exportedAt: new Date().toISOString(),
        exportedBy: user.id,
        history,
        exportDigestSha256,
      };
    } catch (err: any) {
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'PERMISSION_DENIED',
        resourceType: 'TRAINING_HISTORY',
        resourceId: query?.userId || user.id,
        result: 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'RESTRICTED',
        details: { reason: err?.message },
      });
      const status = err.message?.includes('UNAUTHORIZED') ? 403 : 400;
      return reply.code(status).send({ error: err.message });
    }
  });
};
