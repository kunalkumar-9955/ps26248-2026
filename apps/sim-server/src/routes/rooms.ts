import type { FastifyPluginAsync } from 'fastify';
import { roomManager } from '../room_manager.js';
import { requireAuth } from '../auth/middleware.js';
import { joinRateLimiter } from '../auth/crypto.js';
import type { PlayerRole } from '@ps26248/schema';

export const roomRoutes: FastifyPluginAsync = async (fastify) => {
  // List rooms accessible to authenticated officer
  fastify.get('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const rooms = roomManager.listRooms(user);
    return { rooms };
  });

  // Create a new exercise room (Instructor / Director only)
  fastify.post('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const body = request.body as {
      name: string;
      scenarioId: string;
      participantLimit?: number;
    };

    if (!body?.name || !body?.scenarioId) {
      return reply.code(400).send({ error: 'Exercise room name and scenarioId are required' });
    }

    try {
      const room = roomManager.createRoom(user, body.name, body.scenarioId, body.participantLimit || 8);
      return { room };
    } catch (err: any) {
      return reply.code(403).send({ error: err.message });
    }
  });

  // Join exercise room using join code
  fastify.post('/join', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const ip = request.ip || '127.0.0.1';
    const body = request.body as { joinCode: string };

    if (!body?.joinCode) {
      return reply.code(400).send({ error: 'Tactical join code required' });
    }

    const rateKey = `${ip}:${user.id}`;
    if (!joinRateLimiter.attempt(rateKey)) {
      return reply.code(429).send({ error: 'Too many join attempts. Please wait 60 seconds.' });
    }

    try {
      const room = roomManager.joinRoomByCode(body.joinCode, user);
      joinRateLimiter.reset(rateKey);
      return { room };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Get specific room details and live roster
  fastify.get('/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const room = roomManager.getRoom(id, user.id);
    if (!room) {
      return reply.code(404).send({ error: 'Exercise room not found' });
    }

    return { room };
  });

  // Assign or reallocate participant role (Directing Staff only)
  fastify.post('/:id/assign-role', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const body = request.body as { targetUserId: string; role: PlayerRole };

    if (!body?.targetUserId || !body?.role) {
      return reply.code(400).send({ error: 'targetUserId and role are required' });
    }

    try {
      const room = roomManager.assignMemberRole(id, user, body.targetUserId, body.role);
      return { room };
    } catch (err: any) {
      return reply.code(403).send({ error: err.message });
    }
  });

  // Toggle readiness state
  fastify.post('/:id/ready', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const body = request.body as { isReady: boolean };

    try {
      const room = roomManager.setReady(id, user, Boolean(body?.isReady));
      return { room };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Kick member from room
  fastify.post('/:id/kick', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const body = request.body as { targetUserId: string };

    if (!body?.targetUserId) {
      return reply.code(400).send({ error: 'targetUserId is required' });
    }

    try {
      const room = roomManager.kickMember(id, user, body.targetUserId);
      return { room };
    } catch (err: any) {
      return reply.code(403).send({ error: err.message });
    }
  });

  // Leave room
  fastify.post('/:id/leave', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    roomManager.leaveRoom(id, user);
    return { success: true, message: 'Departed exercise room' };
  });

  // Start exercise (Instructor / Director only)
  fastify.post('/:id/start', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };

    try {
      const result = roomManager.startRoomExercise(id, user);
      return {
        room: result.room,
        sessionId: result.sessionId,
      };
    } catch (err: any) {
      return reply.code(403).send({ error: err.message });
    }
  });

  // Pause exercise
  fastify.post('/:id/pause', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };

    try {
      const room = roomManager.pauseRoomExercise(id, user);
      return { room };
    } catch (err: any) {
      return reply.code(403).send({ error: err.message });
    }
  });

  // Close room
  fastify.post('/:id/close', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };

    try {
      roomManager.closeRoom(id, user);
      return { success: true, message: 'Exercise room closed' };
    } catch (err: any) {
      return reply.code(403).send({ error: err.message });
    }
  });
};
