import type { FastifyRequest, FastifyReply } from 'fastify';
import type { PlayerRole } from '@ps26248/schema';
import { authService } from './service.js';
import type { AuthUser, ActionType, PermissionContext } from './permissions.js';
import { checkPermission } from './permissions.js';
import { db } from '../db.js';
import { logger, sanitizeUrlForLog } from '../logger.js';
import { auditService } from '../audit_service.js';

export function extractBearerToken(request: FastifyRequest): string | null {
  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7).trim();
    if (token) return token;
  }
  const headerToken = request.headers['x-auth-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return null;
}

export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<AuthUser | null> {
  const token = extractBearerToken(request);

  if (!token) {
    logger.security('AUTH', 'MISSING_AUTH_TOKEN', `Unauthenticated request blocked: ${request.method} ${sanitizeUrlForLog(request.url)}`, {
      correlationId: (request as any).correlationId,
    });
    reply.code(401).send({ error: 'Authentication required. Missing token.' });
    return null;
  }

  const user = authService.verifyToken(token);
  if (!user) {
    logger.security('AUTH', 'INVALID_OR_EXPIRED_TOKEN', `Rejected invalid/expired token on ${request.method} ${sanitizeUrlForLog(request.url)}`, {
      correlationId: (request as any).correlationId,
    });
    auditService.record({
      actorUserId: 'anonymous',
      actorRole: 'UNAUTHENTICATED',
      action: 'AUTH_TOKEN_REJECTED',
      resourceType: 'API',
      resourceId: sanitizeUrlForLog(request.url),
      result: 'FAILURE',
      correlationId: (request as any).correlationId,
      classification: 'SYSTEM_SENSITIVE',
      details: { method: request.method, path: sanitizeUrlForLog(request.url) },
      ipAddress: request.ip,
    });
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
  context?: PermissionContext & { correlationId?: string; sessionId?: string | null; roomId?: string | null; resourceId?: string | null }
): boolean {
  const check = checkPermission(user, action, context);
  if (!check.allowed) {
    logger.security('AUTH', 'PERMISSION_DENIED', `Permission denied (${action}) for user ${user.username}`, {
      correlationId: context?.correlationId,
      details: { userId: user.id, action, reason: check.reason },
    });
    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'PERMISSION_DENIED',
      resourceType: 'PERMISSION',
      resourceId: context?.resourceId || action,
      sessionId: context?.sessionId || null,
      roomId: context?.roomId || null,
      result: 'FAILURE',
      correlationId: context?.correlationId || undefined,
      classification: 'RESTRICTED',
      details: { attemptedAction: action, reason: check.reason },
    });
    reply.code(403).send({ error: check.reason || 'Permission denied for this military operation' });
    return false;
  }
  return true;
}

export interface SessionAccessResult {
  allowed: boolean;
  effectiveRole: PlayerRole;
  isInstructorOrDirector: boolean;
  isAdmin: boolean;
  isMember: boolean;
  reason?: string;
}

/**
 * Server-side room/session membership and role resolution.
 * Never trusts client-provided role headers or payload roles.
 */
export function resolveSessionAccess(user: AuthUser, sessionId: string): SessionAccessResult {
  const isAdmin = user.systemRole === 'ADMIN';
  const isGlobalInstructor =
    user.systemRole === 'INSTRUCTOR' ||
    (user.systemRole !== 'ADMIN' && user.defaultRole === 'WHITE_CELL_DIRECTOR');

  // Check if session is bound to a multiplayer room
  const linkedRoom = db.prepare('SELECT id, creator_id FROM rooms WHERE session_id = ?').get(sessionId) as
    | { id: string; creator_id: string }
    | undefined;

  if (linkedRoom) {
    const member = db
      .prepare('SELECT assigned_role FROM room_members WHERE room_id = ? AND user_id = ?')
      .get(linkedRoom.id, user.id) as { assigned_role: string } | undefined;

    if (member) {
      return {
        allowed: true,
        effectiveRole: member.assigned_role as PlayerRole,
        isInstructorOrDirector:
          isGlobalInstructor || member.assigned_role === 'WHITE_CELL_DIRECTOR' || linkedRoom.creator_id === user.id,
        isAdmin,
        isMember: true,
      };
    }

    if (linkedRoom.creator_id === user.id) {
      return {
        allowed: true,
        effectiveRole: 'WHITE_CELL_DIRECTOR',
        isInstructorOrDirector: true,
        isAdmin,
        isMember: true,
      };
    }

    if ((user.systemRole !== 'ADMIN' && user.defaultRole === 'WHITE_CELL_DIRECTOR') || isAdmin) {
      return {
        allowed: true,
        effectiveRole: user.systemRole !== 'ADMIN' && user.defaultRole === 'WHITE_CELL_DIRECTOR' ? 'WHITE_CELL_DIRECTOR' : user.defaultRole,
        isInstructorOrDirector: user.systemRole !== 'ADMIN' && user.defaultRole === 'WHITE_CELL_DIRECTOR',
        isAdmin,
        isMember: false,
      };
    }

    return {
      allowed: false,
      effectiveRole: 'OBSERVER',
      isInstructorOrDirector: false,
      isAdmin: false,
      isMember: false,
      reason: 'Cross-room access denied: you are not assigned to the exercise room for this session.',
    };
  }

  // Check explicit session_participants table
  const participantCountRow = db
    .prepare('SELECT COUNT(*) as cnt FROM session_participants WHERE session_id = ?')
    .get(sessionId) as { cnt: number };

  if (participantCountRow && participantCountRow.cnt > 0) {
    const participant = db
      .prepare('SELECT role FROM session_participants WHERE session_id = ? AND user_id = ?')
      .get(sessionId, user.id) as { role: string } | undefined;

    if (participant) {
      return {
        allowed: true,
        effectiveRole: participant.role as PlayerRole,
        isInstructorOrDirector: isGlobalInstructor || participant.role === 'WHITE_CELL_DIRECTOR',
        isAdmin,
        isMember: true,
      };
    }

    if ((user.systemRole !== 'ADMIN' && user.defaultRole === 'WHITE_CELL_DIRECTOR') || isAdmin) {
      return {
        allowed: true,
        effectiveRole: user.systemRole !== 'ADMIN' && user.defaultRole === 'WHITE_CELL_DIRECTOR' ? 'WHITE_CELL_DIRECTOR' : user.defaultRole,
        isInstructorOrDirector: user.systemRole !== 'ADMIN' && user.defaultRole === 'WHITE_CELL_DIRECTOR',
        isAdmin,
        isMember: false,
      };
    }

    return {
      allowed: false,
      effectiveRole: 'OBSERVER',
      isInstructorOrDirector: false,
      isAdmin: false,
      isMember: false,
      reason: 'Session access denied: you are not a participant of this exercise session.',
    };
  }

  // Standalone / open pre-provisioned exercise session: resolve strictly from server-side user profile
  const effectiveRole: PlayerRole =
    user.systemRole === 'OBSERVER'
      ? 'OBSERVER'
      : user.defaultRole;

  return {
    allowed: true,
    effectiveRole,
    isInstructorOrDirector: isGlobalInstructor || (user.systemRole !== 'ADMIN' && effectiveRole === 'WHITE_CELL_DIRECTOR'),
    isAdmin,
    isMember: true,
  };
}
