import type { FastifyRequest, FastifyReply } from 'fastify';
import { authService } from './service.js';
import type { AuthUser, ActionType, PermissionContext } from './permissions.js';
import { checkPermission } from './permissions.js';

export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<AuthUser | null> {
  const authHeader = request.headers.authorization;
  let token = authHeader?.startsWith('Bearer ') ? authHeader.substring(7) : (request.headers['x-auth-token'] as string);

  if (!token && (request.query as any)?.token) {
    token = (request.query as any).token;
  }

  if (!token) {
    reply.code(401).send({ error: 'Authentication required. Missing token.' });
    return null;
  }

  const user = authService.verifyToken(token);
  if (!user) {
    reply.code(401).send({ error: 'Session expired or invalid authentication token.' });
    return null;
  }

  (request as any).user = user;
  return user;
}

export function enforcePermission(
  user: AuthUser,
  action: ActionType,
  reply: FastifyReply,
  context?: PermissionContext
): boolean {
  const check = checkPermission(user, action, context);
  if (!check.allowed) {
    reply.code(403).send({ error: check.reason || 'Permission denied for this military operation' });
    return false;
  }
  return true;
}
