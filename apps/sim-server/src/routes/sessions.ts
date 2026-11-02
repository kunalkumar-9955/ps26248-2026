import type { FastifyPluginAsync } from 'fastify';
import { sessionManager } from '../session_manager.js';
import { requireAuth } from '../auth/middleware.js';
import type { TimedInject } from '@ps26248/schema';

export const sessionRoutes: FastifyPluginAsync = async (fastify) => {
  // List sessions
  fastify.get('/', async () => {
    return { sessions: sessionManager.listSessions() };
  });

  // Create new session (Directing Staff only)
  fastify.post('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    if (user.defaultRole !== 'WHITE_CELL_DIRECTOR' && user.systemRole !== 'INSTRUCTOR' && user.systemRole !== 'ADMIN') {
      return reply.code(403).send({ error: 'Only Directing Staff may create simulation sessions' });
    }

    const body = request.body as {
      name: string;
      scenarioId: string;
      seed?: number;
      tickRateMs?: number;
      createdBy?: string;
    };

    if (!body?.name || !body?.scenarioId) {
      return reply.code(400).send({ error: 'Name and scenarioId are required' });
    }

    try {
      const createOpts: any = {
        name: body.name,
        scenarioId: body.scenarioId,
        createdBy: user.displayName || body.createdBy || 'Col. V. Ramanathan',
      };
      if (body.seed !== undefined) createOpts.seed = body.seed;
      if (body.tickRateMs !== undefined) createOpts.tickRateMs = body.tickRateMs;
      const session = sessionManager.createSession(createOpts);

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

  // Get session details
  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) {
      return reply.code(404).send({ error: 'Session not found' });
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

  // Control actions: start, pause, step, speed (Directing Staff only)
  fastify.post('/:id/start', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    if (user.defaultRole !== 'WHITE_CELL_DIRECTOR' && user.systemRole !== 'INSTRUCTOR' && user.systemRole !== 'ADMIN') {
      return reply.code(403).send({ error: 'Only White Cell Director may start the simulation' });
    }

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    sessionManager.startSession(id);
    return { status: session.status, currentTick: session.engine.getCurrentTick() };
  });

  fastify.post('/:id/pause', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    if (user.defaultRole !== 'WHITE_CELL_DIRECTOR' && user.systemRole !== 'INSTRUCTOR' && user.systemRole !== 'ADMIN') {
      return reply.code(403).send({ error: 'Only White Cell Director may pause the simulation' });
    }

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    sessionManager.pauseSession(id);
    return { status: session.status, currentTick: session.engine.getCurrentTick() };
  });

  fastify.post('/:id/step', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    if (user.defaultRole !== 'WHITE_CELL_DIRECTOR' && user.systemRole !== 'INSTRUCTOR' && user.systemRole !== 'ADMIN') {
      return reply.code(403).send({ error: 'Only White Cell Director may step the simulation' });
    }

    const { id } = request.params as { id: string };
    const session = sessionManager.getSession(id);
    if (!session) return reply.code(404).send({ error: 'Session not found' });

    sessionManager.stepSession(id);
    return { status: session.status, currentTick: session.engine.getCurrentTick() };
  });

  fastify.post('/:id/speed', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    if (user.defaultRole !== 'WHITE_CELL_DIRECTOR' && user.systemRole !== 'INSTRUCTOR' && user.systemRole !== 'ADMIN') {
      return reply.code(403).send({ error: 'Only White Cell Director may adjust simulation speed' });
    }

    const { id } = request.params as { id: string };
    const { tickRateMs } = request.body as { tickRateMs: number };
    if (!tickRateMs || tickRateMs < 100) {
      return reply.code(400).send({ error: 'Invalid tickRateMs (minimum 100ms)' });
    }

    sessionManager.setTickRate(id, tickRateMs);
    return { success: true, tickRateMs };
  });

  // White Cell inject trigger (Directing Staff only)
  fastify.post('/:id/inject', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    if (user.defaultRole !== 'WHITE_CELL_DIRECTOR' && user.systemRole !== 'INSTRUCTOR' && user.systemRole !== 'ADMIN') {
      return reply.code(403).send({ error: 'Adversarial inject execution is restricted exclusively to White Cell Director' });
    }

    const { id } = request.params as { id: string };
    const inject = request.body as TimedInject;
    if (!inject?.type) {
      return reply.code(400).send({ error: 'Valid inject payload required' });
    }

    const ok = sessionManager.injectEvent(id, inject);
    if (!ok) return reply.code(404).send({ error: 'Session not found' });

    return { success: true, message: 'Inject applied immediately to simulation engine' };
  });
};
