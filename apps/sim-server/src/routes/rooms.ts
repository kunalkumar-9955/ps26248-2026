import type { FastifyPluginAsync } from 'fastify';
import { roomManager } from '../room_manager.js';
import { requireAuth, enforcePermission } from '../auth/middleware.js';
import { joinRateLimiter, roomCreateRateLimiter } from '../auth/crypto.js';
import { PlayerRoleSchema } from '@ps26248/schema';
import type { PlayerRole } from '@ps26248/schema';
import { emitRoomEvent } from '../ws.js';

export const roomRoutes: FastifyPluginAsync = async (fastify) => {
  // List rooms accessible to authenticated officer
  fastify.get('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const rooms = roomManager.listRooms(user);
    return { rooms };
  });

  // Create a new exercise room (Instructor / Admin only)
  fastify.post('/', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'CREATE_ROOM', reply)) return;

    if (!roomCreateRateLimiter.attempt(`${request.ip || '127.0.0.1'}:${user.id}`)) {
      return reply.code(429).send({ error: 'Too many room creation requests. Please wait before creating another room.' });
    }

    const body = request.body as {
      name?: string;
      scenarioId?: string;
      participantLimit?: number;
      curriculumId?: string;
      curriculumVersion?: number;
      exerciseId?: string;
    } | undefined;

    if (!body?.name || typeof body.name !== 'string' || body.name.trim().length < 2 || body.name.trim().length > 150) {
      return reply.code(400).send({ error: 'Valid exercise room name (2-150 chars) is required' });
    }
    if (!body?.scenarioId || typeof body.scenarioId !== 'string') {
      return reply.code(400).send({ error: 'scenarioId is required' });
    }

    const limit = body.participantLimit ?? 8;
    if (!Number.isInteger(limit) || limit < 2 || limit > 24) {
      return reply.code(400).send({ error: 'participantLimit must be an integer between 2 and 24' });
    }

    try {
      const room = roomManager.createRoom(user, body.name.trim(), body.scenarioId.trim(), limit, {
        curriculumId: body.curriculumId || null,
        curriculumVersion: body.curriculumVersion || null,
        exerciseId: body.exerciseId || null,
      });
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
    const body = request.body as { joinCode?: string } | undefined;

    if (!body?.joinCode || typeof body.joinCode !== 'string' || body.joinCode.trim().length < 4) {
      return reply.code(400).send({ error: 'Valid tactical join code required' });
    }

    const rateKey = `${ip}:${user.id}`;
    if (!joinRateLimiter.attempt(rateKey)) {
      return reply.code(429).send({ error: 'Too many join attempts. Please wait 60 seconds.' });
    }

    try {
      const room = roomManager.joinRoomByCode(body.joinCode, user);
      joinRateLimiter.reset(rateKey);
      emitRoomEvent(room.id, { type: 'ROOM_PRESENCE_UPDATE', roomId: room.id, userId: user.id, timestamp: Date.now() });
      return { room };
    } catch (err: any) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // Get specific room details and live roster (members / creator / instructors / admins only)
  fastify.get('/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const room = roomManager.getRoom(id, user.id);
    if (!room) {
      return reply.code(404).send({ error: 'Exercise room not found' });
    }

    const isMemberOrStaff =
      room.creatorId === user.id ||
      room.members.some((m) => m.userId === user.id) ||
      user.systemRole === 'INSTRUCTOR' ||
      user.systemRole === 'ADMIN';

    if (!isMemberOrStaff) {
      return reply.code(403).send({ error: 'Cross-room access denied: you are not a member of this exercise room.' });
    }

    return { room };
  });

  // Assign or reallocate participant role (Directing Staff / room creator only)
  fastify.post('/:id/assign-role', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const body = request.body as { targetUserId?: string; role?: PlayerRole } | undefined;

    if (!body?.targetUserId || !body?.role || !PlayerRoleSchema.safeParse(body.role).success) {
      return reply.code(400).send({ error: 'Valid targetUserId and tactical role are required' });
    }

    try {
      const room = roomManager.assignMemberRole(id, user, body.targetUserId, body.role);
      emitRoomEvent(id, { type: 'ROOM_PRESENCE_UPDATE', roomId: id, userId: body.targetUserId, timestamp: Date.now() });
      return { room };
    } catch (err: any) {
      const status = err.message?.includes('not found') ? 404 : err.message?.includes('Unauthorized') ? 403 : 400;
      return reply.code(status).send({ error: err.message });
    }
  });

  // Toggle readiness state
  fastify.post('/:id/ready', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };
    const existing = roomManager.getRoom(id, user.id);
    if (!existing) return reply.code(404).send({ error: 'Exercise room not found' });
    if (!existing.members.some((m) => m.userId === user.id)) {
      return reply.code(403).send({ error: 'Cross-room access denied: not a member of this room.' });
    }

    const body = request.body as { isReady?: boolean } | undefined;

    try {
      const room = roomManager.setReady(id, user, Boolean(body?.isReady));
      emitRoomEvent(id, { type: 'ROOM_PRESENCE_UPDATE', roomId: id, userId: user.id, timestamp: Date.now() });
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
    const body = request.body as { targetUserId?: string } | undefined;

    if (!body?.targetUserId) {
      return reply.code(400).send({ error: 'targetUserId is required' });
    }

    try {
      const room = roomManager.kickMember(id, user, body.targetUserId);
      return { room };
    } catch (err: any) {
      const status = err.message?.includes('not found') ? 404 : err.message?.includes('Unauthorized') ? 403 : 400;
      return reply.code(status).send({ error: err.message });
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
      emitRoomEvent(id, {
        type: 'EXERCISE_STATUS',
        roomId: id,
        sessionId: result.sessionId,
        status: 'RUNNING',
        timestamp: Date.now(),
      });
      return {
        room: result.room,
        sessionId: result.sessionId,
      };
    } catch (err: any) {
      const status = err.message?.includes('not found') ? 404 : err.message?.includes('Unauthorized') ? 403 : 400;
      return reply.code(status).send({ error: err.message });
    }
  });

  // Pause exercise
  fastify.post('/:id/pause', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const { id } = request.params as { id: string };

    try {
      const room = roomManager.pauseRoomExercise(id, user);
      emitRoomEvent(id, {
        type: 'EXERCISE_STATUS',
        roomId: id,
        sessionId: room.sessionId,
        status: 'PAUSED',
        timestamp: Date.now(),
      });
      return { room };
    } catch (err: any) {
      const status = err.message?.includes('not found') ? 404 : err.message?.includes('Unauthorized') ? 403 : 400;
      return reply.code(status).send({ error: err.message });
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
      const status = err.message?.includes('not found') ? 404 : err.message?.includes('Unauthorized') ? 403 : 400;
      return reply.code(status).send({ error: err.message });
    }
  });
};
