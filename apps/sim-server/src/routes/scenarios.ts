import type { FastifyPluginAsync } from 'fastify';
import { scenarioManager } from '../scenario_manager.js';
import { requireAuth } from '../auth/middleware.js';
import type { Scenario } from '@ps26248/schema';

export const scenarioRoutes: FastifyPluginAsync = async (fastify) => {
  // List all scenarios with search, filter, and metadata
  fastify.get('/', async (request) => {
    const query = request.query as {
      search?: string;
      difficulty?: string;
      domain?: string;
      includeArchived?: string;
    };

    const filter: { search?: string; difficulty?: string; domain?: string; includeArchived?: boolean } = {};
    if (query.search) filter.search = query.search;
    if (query.difficulty) filter.difficulty = query.difficulty;
    if (query.domain) filter.domain = query.domain;
    if (query.includeArchived !== undefined) filter.includeArchived = query.includeArchived === 'true';

    const scenarios = scenarioManager.listScenarios(filter);

    return { scenarios };
  });

  // Validate a scenario payload
  fastify.post('/validate', async (request) => {
    const body = request.body as Scenario;
    const result = scenarioManager.validateScenario(body);
    return { validation: result };
  });

  // Run a sandboxed playability check
  fastify.post('/playtest', async (request, reply) => {
    const body = request.body as any;
    const target = body.scenario || (body.entities ? (body as Scenario) : body.scenarioId);
    if (!target) {
      return reply.code(400).send({ error: 'scenario or scenarioId required' });
    }

    const result = scenarioManager.playtestScenario(target, body.seed, body.ticks || 25);
    return { playtest: result };
  });

  // Get single scenario full details
  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const scenario = scenarioManager.getScenario(id);
    if (!scenario) {
      return reply.code(404).send({ error: 'Scenario not found' });
    }
    const validation = scenarioManager.validateScenario(scenario);
    return { scenario, validation };
  });

  // Create a new custom scenario (Directing Staff only)
  fastify.post('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const body = request.body as Partial<Scenario>;
    if (!body?.name) {
      return reply.code(400).send({ error: 'Scenario name is required' });
    }

    try {
      const created = scenarioManager.createScenario(user, body);
      return { scenario: created };
    } catch (err: any) {
      return reply.code(403).send({ error: err.message });
    }
  });

  // Update an existing scenario (Author / Admin only)
  fastify.put('/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const body = request.body as Partial<Scenario>;

    try {
      const updated = scenarioManager.updateScenario(id, user, body);
      return { scenario: updated };
    } catch (err: any) {
      return reply.code(403).send({ error: err.message });
    }
  });

  // Duplicate scenario
  fastify.post('/:id/duplicate', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const body = request.body as { name?: string };

    try {
      const duplicated = scenarioManager.duplicateScenario(id, user, body?.name);
      return { scenario: duplicated };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Archive scenario
  fastify.post('/:id/archive', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    try {
      scenarioManager.archiveScenario(id, user);
      return { success: true, message: 'Scenario archived' };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Restore scenario from archive
  fastify.post('/:id/restore', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    try {
      scenarioManager.restoreScenario(id, user);
      return { success: true, message: 'Scenario restored' };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Delete scenario
  fastify.delete('/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    try {
      scenarioManager.deleteScenario(id, user);
      return { success: true, message: 'Scenario permanently deleted' };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Publish a scenario version
  fastify.post('/:id/publish', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const body = request.body as { changeNotes?: string };

    try {
      const published = scenarioManager.publishScenario(id, user, body?.changeNotes);
      return { scenario: published };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Import scenario from JSON
  fastify.post('/import', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const body = request.body as { scenarioJson: string };
    if (!body?.scenarioJson) {
      return reply.code(400).send({ error: 'scenarioJson string required' });
    }

    try {
      const parsed = JSON.parse(body.scenarioJson) as Scenario;
      const validation = scenarioManager.validateScenario(parsed);
      if (!validation.valid) {
        return reply.code(400).send({
          error: `Import failed schema validation: ${validation.errors.map((e) => e.message).join('; ')}`,
        });
      }

      // Generate fresh ID so it doesn't overwrite existing
      parsed.id = `scen-${Math.random().toString(36).substring(2, 9)}`;
      parsed.name = `${parsed.name} (Imported)`;
      const created = scenarioManager.createScenario(user, parsed);
      return { scenario: created };
    } catch (err: any) {
      return reply.code(400).send({ error: `Invalid scenario JSON: ${err.message}` });
    }
  });
};
