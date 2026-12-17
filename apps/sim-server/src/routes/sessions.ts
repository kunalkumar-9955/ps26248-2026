import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { requireAuth, enforcePermission, resolveSessionAccess } from '../auth/middleware.js';
import { authService } from '../auth/service.js';
import { InjectTypeSchema, type TimedInject } from '@ps26248/schema';

export const sessionRoutes: FastifyPluginAsync = async (fastify) => {
  // List sessions accessible to the authenticated user
  fastify.get('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const allSessions = sessionManager.listSessions();
    const visible = allSessions.filter((s) => resolveSessionAccess(user, s.id).allowed);
    return { sessions: visible };
  });

  // Create new session (Directing Staff / Admin only)
  fastify.post('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'CREATE_ROOM', reply)) return;

    const body = request.body as {
      name?: string;
      scenarioId?: string;
      seed?: number;
      tickRateMs?: number;
    } | undefined;

    if (!body?.name || typeof body.name !== 'string' || !body?.scenarioId || typeof body.scenarioId !== 'string') {
      return reply.code(400).send({ error: 'Name and scenarioId are required' });
    }

    try {
      const createOpts: any = {
        name: body.name.trim(),
        scenarioId: body.scenarioId.trim(),
        createdBy: user.displayName,
      };
      if (body.seed !== undefined && Number.isFinite(Number(body.seed))) {
        createOpts.seed = Number(body.seed);
      }
      if (body.tickRateMs !== undefined && Number.isFinite(Number(body.tickRateMs))) {
        createOpts.tickRateMs = Number(body.tickRateMs);
      }
      const session = sessionManager.createSession(createOpts);
      authService.logAudit(user.id, 'SESSION_CREATED', 'SESSION', session.id, { scenarioId: session.scenario.id });

      return {
        session: {
          id: session.id,
          name: session.name,
          scenarioId: session.scenario.id,
          scenarioTitle: session.scenario.name,
          status: session.status,
          currentTick: session.engine.getCurrentTick(),
          maxTicks: session.scenario.maxDurationTicks,
          tickRateMs: session.tickRateMs,
        },
      };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Get session details (requires membership for room-bound sessions)
  fastify.get('/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) {
      return reply.code(404).send({ error: 'Session not found' });
    }

    const access = resolveSessionAccess(user, id);
    if (!access.allowed) {
      return reply.code(403).send({ error: access.reason });
    }

    return {
      session: {
        id: session.id,
        name: session.name,
        scenarioId: session.scenario.id,
        scenarioTitle: session.scenario.name,
        status: session.status,
        currentTick: session.engine.getCurrentTick(),
        maxTicks: session.scenario.maxDurationTicks,
        tickRateMs: session.tickRateMs,
        clientCount: session.clients.size,
      },
    };
  });

  // Control actions: start, pause, step, speed (Directing Staff / White Cell only)
  fastify.post('/:id/start', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, id);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });
    if (!enforcePermission(user, 'START_EXERCISE', reply, { assignedRole: access.effectiveRole })) return;

    sessionManager.startSession(id);
    authService.logAudit(user.id, 'SESSION_STARTED', 'SESSION', id);
    return { status: session.status, currentTick: session.engine.getCurrentTick() };
  });

  fastify.post('/:id/pause', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, id);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });
    if (!enforcePermission(user, 'PAUSE_EXERCISE', reply, { assignedRole: access.effectiveRole })) return;

    sessionManager.pauseSession(id);
    authService.logAudit(user.id, 'SESSION_PAUSED', 'SESSION', id);
    return { status: session.status, currentTick: session.engine.getCurrentTick() };
  });

  fastify.post('/:id/complete', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, id);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });
    if (!enforcePermission(user, 'PAUSE_EXERCISE', reply, { assignedRole: access.effectiveRole })) return;

    sessionManager.completeSession(id);
    authService.logAudit(user.id, 'SESSION_COMPLETED', 'SESSION', id);
    return {
      success: true,
      sessionId: id,
      status: session.status,
      currentTick: session.engine.getCurrentTick(),
    };
  });

  fastify.post('/:id/step', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, id);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });
    if (!enforcePermission(user, 'STEP_EXERCISE', reply, { assignedRole: access.effectiveRole })) return;

    sessionManager.stepSession(id);
    return { status: session.status, currentTick: session.engine.getCurrentTick() };
  });

  fastify.post('/:id/speed', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, id);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });
    if (!enforcePermission(user, 'SET_SPEED', reply, { assignedRole: access.effectiveRole })) return;

    const { tickRateMs } = (request.body as { tickRateMs?: number }) || {};
    if (!tickRateMs || !Number.isFinite(Number(tickRateMs)) || Number(tickRateMs) < 100 || Number(tickRateMs) > 10000) {
      return reply.code(400).send({ error: 'Invalid tickRateMs (must be between 100 and 10000 ms)' });
    }

    sessionManager.setTickRate(id, Number(tickRateMs));
    authService.logAudit(user.id, 'SIM_CONFIG_UPDATED', 'SESSION', id, { tickRateMs: session.tickRateMs }, undefined, {
      actorRole: access.effectiveRole,
      sessionId: id,
    });
    return { success: true, tickRateMs: session.tickRateMs };
  });

  // White Cell inject trigger (White Cell Director / Instructor only)
  fastify.post('/:id/inject', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, id);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });
    if (!enforcePermission(user, 'TRIGGER_INJECT', reply, { assignedRole: access.effectiveRole })) return;

    const inject = request.body as TimedInject | undefined;
    const allowedInjectAliases = new Set(['EW_JAMMING', 'CYBER_ATTACK', 'COMM_JAM', 'WEATHER_EVENT', 'COMM_RESTORE', 'PACE_RESTORE']);
    if (!inject?.type || (!InjectTypeSchema.safeParse(inject.type).success && !allowedInjectAliases.has(inject.type))) {
      return reply.code(400).send({ error: 'Valid inject payload with recognized type is required' });
    }

    const ok = sessionManager.injectEvent(id, inject);
    if (!ok) return reply.code(404).send({ error: 'Session not found' });

    authService.logAudit(user.id, 'INJECT_TRIGGERED', 'SESSION', id, { injectType: inject.type });
    return { success: true, message: 'Inject applied immediately to simulation engine' };
  });

  // Update session EMCON discipline posture (Director / Instructor / authorized Commander)
  fastify.post('/:id/emcon', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    const access = resolveSessionAccess(user, id);
    if (!access.allowed) return reply.code(403).send({ error: access.reason });
    if (
      !access.isInstructorOrDirector &&
      !enforcePermission(user, 'SUBMIT_ORDER', reply, { assignedRole: access.effectiveRole })
    ) {
      return;
    }

    const { emconState } = (request.body as { emconState?: 'ACTIVE' | 'REDUCED' | 'SILENT' }) || {};
    if (!emconState || !['ACTIVE', 'REDUCED', 'SILENT'].includes(emconState)) {
      return reply.code(400).send({ error: 'emconState must be ACTIVE, REDUCED, or SILENT' });
    }

    sessionManager.setEmconMode(id, emconState, user.id);
    authService.logAudit(user.id, 'SIM_CONFIG_UPDATED', 'SESSION', id, { emconState }, undefined, {
      actorRole: access.effectiveRole,
      sessionId: id,
    });
    return { success: true, emconState };
  });
};
