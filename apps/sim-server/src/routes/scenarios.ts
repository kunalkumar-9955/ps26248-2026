import crypto from 'node:crypto';
import type { FastifyPluginAsync } from 'fastify';
import { scenarioManager } from '../scenario_manager.js';
import { requireAuth, enforcePermission } from '../auth/middleware.js';
import { auditService } from '../audit_service.js';
import type { Scenario } from '@ps26248/schema';

export const scenarioRoutes: FastifyPluginAsync = async (fastify) => {
  // List all scenarios with search, filter, and metadata (authenticated users)
  fastify.get('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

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

  // Validate a scenario payload (Directing Staff / Admin only)
  fastify.post('/validate', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const body = request.body as Scenario;
    const result = scenarioManager.validateScenario(body);
    return { validation: result };
  });

  // Run a sandboxed playability check (Directing Staff / Admin only)
  fastify.post('/playtest', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const body = request.body as any;
    const target = body?.scenario || (body?.entities ? (body as Scenario) : body?.scenarioId);
    if (!target) {
      return reply.code(400).send({ error: 'scenario or scenarioId required' });
    }

    const ticks = Math.max(1, Math.min(200, Number(body.ticks) || 25));
    const result = scenarioManager.playtestScenario(target, body.seed, ticks);
    return { playtest: result };
  });

  // Get single scenario full details (Instructors/Admins get full ground truth; trainees get metadata/overview or 403 on full ground truth)
  fastify.get('/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const scenario = scenarioManager.getScenario(id);
    if (!scenario) {
      return reply.code(404).send({ error: 'Scenario not found' });
    }

    const isStaff = user.systemRole === 'INSTRUCTOR' || user.systemRole === 'ADMIN' || user.defaultRole === 'WHITE_CELL_DIRECTOR';
    if (!isStaff) {
      // Do not expose hostile entities, hidden injects, or scheduled SAGAT answers to trainees pre-exercise
      return {
        scenario: {
          id: scenario.id,
          version: scenario.version,
          name: scenario.name,
          description: scenario.description,
          commandersIntent: scenario.commandersIntent,
          difficultyPreset: scenario.difficultyPreset,
          maxDurationTicks: scenario.maxDurationTicks,
          tags: scenario.tags,
        },
      };
    }

    const validation = scenarioManager.validateScenario(scenario);
    return { scenario, validation };
  });

  // Create a new custom scenario (Directing Staff / Admin only)
  fastify.post('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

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
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const { id } = request.params as { id: string };
    const body = request.body as Partial<Scenario>;

    try {
      const updated = scenarioManager.updateScenario(id, user, body);
      return { scenario: updated };
    } catch (err: any) {
      const status = err.message?.includes('not found') ? 404 : 403;
      return reply.code(status).send({ error: err.message });
    }
  });

  // Duplicate scenario (Directing Staff / Admin only)
  fastify.post('/:id/duplicate', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const { id } = request.params as { id: string };
    const body = request.body as { name?: string };

    try {
      const duplicated = scenarioManager.duplicateScenario(id, user, body?.name);
      return { scenario: duplicated };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Archive scenario (Directing Staff / Admin only)
  fastify.post('/:id/archive', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const { id } = request.params as { id: string };
    try {
      scenarioManager.archiveScenario(id, user);
      return { success: true, message: 'Scenario archived' };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Restore scenario from archive (Directing Staff / Admin only)
  fastify.post('/:id/restore', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const { id } = request.params as { id: string };
    try {
      scenarioManager.restoreScenario(id, user);
      return { success: true, message: 'Scenario restored' };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Delete scenario (Directing Staff / Admin only)
  fastify.delete('/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const { id } = request.params as { id: string };
    try {
      scenarioManager.deleteScenario(id, user);
      return { success: true, message: 'Scenario permanently deleted' };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Export scenario JSON (Directing Staff / Admin only)
  fastify.get('/:id/export', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const { id } = request.params as { id: string };
    const scenario = scenarioManager.getScenario(id);
    if (!scenario) {
      return reply.code(404).send({ error: 'Scenario not found' });
    }

    const serialized = JSON.stringify(scenario);
    const sha = crypto.createHash('sha256').update(serialized).digest('hex');

    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'SCENARIO_EXPORTED',
      resourceType: 'SCENARIO',
      resourceId: scenario.id,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INTERNAL',
      details: { version: scenario.version, exportDigestSha256: sha },
    });

    reply.header('Content-Type', 'application/json; charset=utf-8');
    reply.header('Content-Disposition', `attachment; filename="ps26248-scenario-${id.replace(/[^a-zA-Z0-9_-]/g, '')}.json"`);
    reply.header('X-PS26248-Classification', 'INTERNAL');
    reply.header('X-PS26248-Export-Version', 'ps26248-export-v1.0');
    reply.header('X-PS26248-Export-Sha256', sha);
    return scenario;
  });

  // Publish a scenario version (Directing Staff / Admin only)
  fastify.post('/:id/publish', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const { id } = request.params as { id: string };
    const body = request.body as { changeNotes?: string };

    try {
      const published = scenarioManager.publishScenario(id, user, body?.changeNotes);
      return published;
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Import scenario from JSON (Directing Staff / Admin only)
  fastify.post('/import', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_SCENARIOS', reply)) return;

    const body = request.body as { scenarioJson?: string };
    if (!body?.scenarioJson || typeof body.scenarioJson !== 'string') {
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

      parsed.id = `scen-${Math.random().toString(36).substring(2, 9)}`;
      parsed.name = `${parsed.name} (Imported)`;
      const created = scenarioManager.createScenario(user, parsed);
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'SCENARIO_IMPORTED',
        resourceType: 'SCENARIO',
        resourceId: created.id,
        result: 'SUCCESS',
        correlationId: (request as any).correlationId,
        classification: 'INTERNAL',
        details: { name: created.name },
      });
      return { scenario: created };
    } catch (err: any) {
      return reply.code(400).send({ error: `Invalid scenario JSON: ${err.message}` });
    }
  });
};
