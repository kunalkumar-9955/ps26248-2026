import type { FastifyPluginAsync } from 'fastify';
import { db } from '../db.js';
import { authService } from '../auth/service.js';
import { loginRateLimiter } from '../auth/crypto.js';
import { extractBearerToken, requireAuth } from '../auth/middleware.js';
import { auditService } from '../audit_service.js';

export const authRoutes: FastifyPluginAsync = async (fastify) => {
  // List registered military roles/users (explicitly excludes password_hash & salt)
  fastify.get('/users', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    const users = db.prepare(
      'SELECT id, username, display_name, rank, default_role, system_role, preferred_lang, COALESCE(is_active, 1) as is_active, created_at FROM users WHERE COALESCE(is_active, 1) = 1 ORDER BY username ASC'
    ).all();
    return { users };
  });

  // Login: Authenticate officer with mandatory password verification and issue 24h token
  fastify.post('/login', async (request, reply) => {
    const ip = request.ip || '127.0.0.1';
    const body = request.body as { username?: string; userId?: string; role?: string; password?: string } | undefined;

    if (!body?.username && !body?.userId && !body?.role) {
      return reply.code(400).send({ error: 'Username, userId, or role is required' });
    }
    if (!body?.password || typeof body.password !== 'string') {
      return reply.code(401).send({ error: 'Password is required for authentication' });
    }

    const rateKey = `${ip}:${body.username || body.userId || body.role}`;
    if (!loginRateLimiter.attempt(rateKey)) {
      auditService.record({
        actorUserId: body.userId || body.username || 'anonymous',
        actorRole: 'UNAUTHENTICATED',
        action: 'USER_LOGIN_RATE_LIMITED',
        resourceType: 'AUTH',
        resourceId: body.username || body.userId || body.role || 'login',
        result: 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'SYSTEM_SENSITIVE',
        ipAddress: ip,
      });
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

    const result = await authService.authenticateUserAsync({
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

  // Update persisted UI/content language preference for authenticated officer
  fastify.put('/preferences', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const body = request.body as { language?: string } | undefined;
    if (body?.language !== 'en' && body?.language !== 'hi') {
      return reply.code(400).send({ error: "language must be 'en' or 'hi'" });
    }

    const updated = authService.updateUserLanguage(user.id, body.language);
    if (!updated) {
      return reply.code(404).send({ error: 'User profile not found' });
    }
    return { success: true, preferredLang: body.language, user: updated };
  });

  // Authorized self-service profile correction (displayName, rank, preferredLang only; role escalation blocked)
  fastify.patch('/me/profile', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;

    const body = (request.body || {}) as {
      displayName?: string;
      rank?: string;
      preferredLang?: 'en' | 'hi';
      systemRole?: string;
      defaultRole?: string;
    };

    if (body.systemRole !== undefined || body.defaultRole !== undefined) {
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'PERMISSION_DENIED',
        resourceType: 'USER',
        resourceId: user.id,
        result: 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'RESTRICTED',
        details: { attemptedPrivilegeChange: true },
      });
      return reply.code(403).send({ error: 'Users cannot self-modify functional or system roles.' });
    }

    const nextName = body.displayName !== undefined ? body.displayName.trim() : user.displayName;
    const nextRank = body.rank !== undefined ? body.rank.trim() : user.rank;
    const nextLang = body.preferredLang === 'hi' || body.preferredLang === 'en' ? body.preferredLang : (user.preferredLang || 'en');

    if (!nextName || nextName.length > 80 || !nextRank || nextRank.length > 40) {
      return reply.code(400).send({ error: 'Valid displayName (<=80) and rank (<=40) required.' });
    }

    const now = new Date().toISOString();
    db.prepare('UPDATE users SET display_name = ?, rank = ?, preferred_lang = ?, updated_at = ? WHERE id = ?')
      .run(nextName, nextRank, nextLang, now, user.id);

    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'USER_PROFILE_SELF_CORRECTED',
      resourceType: 'USER',
      resourceId: user.id,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INTERNAL',
      details: { fieldsUpdated: Object.keys(body).filter((k) => ['displayName', 'rank', 'preferredLang'].includes(k)) },
    });

    return {
      success: true,
      user: {
        ...user,
        displayName: nextName,
        rank: nextRank,
        preferredLang: nextLang,
      },
    };
  });

  // Revoke active token on logout
  fastify.post('/logout', async (request) => {
    const token = extractBearerToken(request);
    if (token) {
      authService.revokeToken(token);
    }
    return { success: true, message: 'Officer session terminated' };
  });
};
