import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { authService } from '../auth/service.js';
import { loginRateLimiter } from '../auth/crypto.js';
import { requireAuth } from '../auth/middleware.js';

export const authRoutes: FastifyPluginAsync = async (fastify) => {
  // Get all registered military roles/users
  fastify.get('/users', async () => {
    const users = db.prepare('SELECT id, username, display_name, rank, default_role, system_role, created_at FROM users').all();
    return { users };
  });

  // Login: Authenticate officer and issue secure session token
  fastify.post('/login', async (request, reply) => {
    const ip = request.ip || '127.0.0.1';
    const body = request.body as { username?: string; userId?: string; role?: string; password?: string };

    if (!body?.username && !body?.userId && !body?.role) {
      return reply.code(400).send({ error: 'Username, userId, or role required' });
    }

    const rateKey = `${ip}:${body.username || body.userId || body.role}`;
    if (!loginRateLimiter.attempt(rateKey)) {
      return reply.code(429).send({ error: 'Too many authentication attempts. Please wait 60 seconds.' });
    }

    let targetUsername = body.username;
    let targetUserId = body.userId;

    if (!targetUsername && !targetUserId && body.role) {
      const userByRole = db.prepare('SELECT id, username FROM users WHERE default_role = ?').get(body.role) as any;
      if (userByRole) {
        targetUserId = userByRole.id;
        targetUsername = userByRole.username;
      }
    }

    const result = authService.authenticateUser({
      username: targetUsername,
      userId: targetUserId,
      password: body.password,
    });

    if (!result) {
      return reply.code(401).send({ error: 'Invalid officer credentials or profile not found' });
    }

    loginRateLimiter.reset(rateKey);

    return {
      user: result.user,
      token: result.token,
      expiresAt: result.expiresAt,
    };
  });

  // Verify active token & fetch authenticated profile
  fastify.get('/me', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    return { user };
  });

  // Revoke active token on logout
  fastify.post('/logout', async (request, reply) => {
    const authHeader = request.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : (request.headers['x-auth-token'] as string);
    if (token) {
      authService.revokeToken(token);
    }
    return { success: true, message: 'Officer session terminated' };
  });
};
