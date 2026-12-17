import type { WebSocket } from 'ws';
import type { FastifyInstance } from 'fastify';
import { sessionManager } from './session_manager.js';
import { roomManager } from './room_manager.js';
import { authService } from './auth/service.js';
import { checkPermission, type AuthUser } from './auth/permissions.js';
import { resolveSessionAccess } from './auth/middleware.js';
import { db, getIdempotentRecord, saveIdempotentRecord } from './db.js';
import { RateLimiter, messageRateLimiter, decisionRateLimiter } from './auth/crypto.js';
import { logger, toSafeErrorDetails } from './logger.js';
import type { PlayerRole } from '@ps26248/schema';
import { auditService } from './audit_service.js';

const wsMessageRateLimiter = new RateLimiter(120, 10000); // 120 frames per 10 seconds per socket
const MAX_RECENT_FAILURES = 25;

export interface ConnectionFailureEntry {
  timestamp: string;
  reason: string;
  sessionId?: string | undefined;
  roomId?: string | undefined;
}

class WebSocketMonitor {
  private activeConnections = 0;
  private totalConnections = 0;
  private reconnectCount = 0;
  private rejectedAuthCount = 0;
  private heartbeatsFailed = 0;
  private duplicateEventsPrevented = 0;
  private recentConnectionFailures: ConnectionFailureEntry[] = [];

  public onConnect(isReconnect = false) {
    this.activeConnections++;
    this.totalConnections++;
    if (isReconnect) this.reconnectCount++;
  }

  public onDisconnect() {
    this.activeConnections = Math.max(0, this.activeConnections - 1);
  }

  public onAuthFailure(reason = 'AUTH_FAILED', context?: { sessionId?: string | null; roomId?: string | null }) {
    this.rejectedAuthCount++;
    this.recentConnectionFailures.unshift({
      timestamp: new Date().toISOString(),
      reason,
      sessionId: context?.sessionId || undefined,
      roomId: context?.roomId || undefined,
    });
    if (this.recentConnectionFailures.length > MAX_RECENT_FAILURES) {
      this.recentConnectionFailures.length = MAX_RECENT_FAILURES;
    }
  }

  public onHeartbeatTimeout(sessionId?: string | null) {
    this.heartbeatsFailed++;
    this.recentConnectionFailures.unshift({
      timestamp: new Date().toISOString(),
      reason: 'HEARTBEAT_TIMEOUT',
      sessionId: sessionId || undefined,
    });
    if (this.recentConnectionFailures.length > MAX_RECENT_FAILURES) {
      this.recentConnectionFailures.length = MAX_RECENT_FAILURES;
    }
  }

  public onDuplicatePrevented() {
    this.duplicateEventsPrevented++;
  }

  public getStats() {
    return {
      activeConnections: this.activeConnections,
      totalConnections: this.totalConnections,
      reconnectCount: this.reconnectCount,
      rejectedAuthCount: this.rejectedAuthCount,
      heartbeatsFailed: this.heartbeatsFailed,
      duplicateEventsPrevented: this.duplicateEventsPrevented,
      recentConnectionFailures: [...this.recentConnectionFailures],
    };
  }
}

export const wsMonitor = new WebSocketMonitor();

const activeRoomBroadcasters = new Set<(roomId: string, message: any) => void>();
export function emitRoomEvent(roomId: string, message: any): void {
  for (const fn of activeRoomBroadcasters) {
    try {
      fn(roomId, message);
    } catch {}
  }
}

export function setupWebSocket(fastify: FastifyInstance): void {
  // Map of roomId -> Map<clientKey, { ws, userId, role, cleanup }>
  const roomSockets = new Map<
    string,
    Map<string, { ws: WebSocket; userId: string; role: PlayerRole; forceClose: (code: number, reason: string) => void }>
  >();

  const trackedSockets = new Set<{
    ws: WebSocket;
    isAlive: boolean;
    sessionId: string | null;
    forceClose: (code: number, reason: string) => void;
  }>();

  const heartbeatIntervalMs = Math.max(
    1000,
    parseInt(process.env.WS_HEARTBEAT_INTERVAL_MS || '25000', 10)
  );
  const heartbeatTimer = setInterval(() => {
    for (const entry of trackedSockets) {
      if (entry.ws.readyState !== 1) continue;
      if (!entry.isAlive) {
        wsMonitor.onHeartbeatTimeout(entry.sessionId);
        entry.forceClose(4008, 'Heartbeat timeout');
        continue;
      }
      entry.isAlive = false;
      try {
        entry.ws.ping();
      } catch {
        entry.forceClose(4008, 'Ping failed');
      }
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  function broadcastToRoom(roomId: string, message: any): void {
    const sockets = roomSockets.get(roomId);
    if (!sockets) return;
    const msgStr = JSON.stringify(message);
    for (const client of sockets.values()) {
      if (client.ws.readyState === 1) {
        client.ws.send(msgStr);
      }
    }
  }

  activeRoomBroadcasters.add(broadcastToRoom);

  fastify.addHook('onClose', async () => {
    activeRoomBroadcasters.delete(broadcastToRoom);
    clearInterval(heartbeatTimer);
    for (const entry of [...trackedSockets]) {
      try {
        entry.forceClose(1001, 'Server shutting down');
      } catch {}
    }
    trackedSockets.clear();
  });

  fastify.get('/ws/session', { websocket: true }, (connection: any, req: any) => {
    const ws: WebSocket = connection.socket || connection;
    const url = new URL(req.url, 'http://localhost');

    let roomId: string | null = url.searchParams.get('roomId');
    let sessionId: string | null = url.searchParams.get('sessionId');
    if (roomId === '') roomId = null;
    if (sessionId === '') sessionId = null;

    // Reject tokens in URL query strings explicitly
    if (url.searchParams.has('token')) {
      wsMonitor.onAuthFailure('QUERY_TOKEN_FORBIDDEN', { sessionId, roomId });
      ws.send(JSON.stringify({ type: 'ERROR', code: 'UNAUTHORIZED', message: 'Tokens in URL query strings are forbidden.' }));
      ws.close(4001, 'Forbidden query token');
      return;
    }

    const authHeader = req.headers?.authorization as string | undefined;
    let initialToken: string | null = null;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      initialToken = authHeader.substring(7).trim();
    } else if (typeof req.headers?.['x-auth-token'] === 'string') {
      initialToken = req.headers['x-auth-token'].trim();
    }

    let authenticatedUser: AuthUser | null = null;
    let activeToken: string | null = null;
    let verifiedRole: PlayerRole = 'OBSERVER';
    let clientKey: string | null = null;
    let isRegistered = false;
    let authTimeout: NodeJS.Timeout | null = null;

    const trackedEntry = {
      ws,
      isAlive: true,
      sessionId,
      forceClose: (code: number, reason: string) => {
        try {
          ws.close(code, reason);
        } catch {}
        cleanupConnection();
      },
    };
    trackedSockets.add(trackedEntry);

    ws.on('pong', () => {
      trackedEntry.isAlive = true;
    });

    const cleanupConnection = () => {
      trackedSockets.delete(trackedEntry);
      if (authTimeout) {
        clearTimeout(authTimeout);
        authTimeout = null;
      }
      if (!isRegistered || !clientKey || !authenticatedUser) return;
      isRegistered = false;
      wsMonitor.onDisconnect();

      logger.info('WS', 'WS_DISCONNECTED', `WebSocket disconnected for ${authenticatedUser.username}`, {
        sessionId: sessionId || undefined,
        details: { userId: authenticatedUser.id, role: verifiedRole, clientKey },
      });

      if (roomId) {
        const roomMap = roomSockets.get(roomId);
        if (roomMap) {
          roomMap.delete(clientKey);
          if (roomMap.size === 0) {
            roomSockets.delete(roomId);
          }
        }
        roomManager.recordSocketDisconnect(roomId, authenticatedUser.id, clientKey);

        const stillOnline = roomManager.isUserOnline(roomId, authenticatedUser.id);
        broadcastToRoom(roomId, {
          type: 'ROOM_PRESENCE_UPDATE',
          roomId,
          userId: authenticatedUser.id,
          isOnline: stillOnline,
          timestamp: Date.now(),
        });
      }

      if (sessionId) {
        sessionManager.removeClient(sessionId, clientKey);
      }
    };

    const completeHandshake = (
      token: string,
      overrideRoomId?: string | null,
      overrideSessionId?: string | null,
      isReconnect = false
    ): boolean => {
      if (overrideRoomId !== undefined && overrideRoomId !== null) {
        roomId = overrideRoomId || null;
      }
      if (overrideSessionId !== undefined && overrideSessionId !== null) {
        sessionId = overrideSessionId || null;
      }
      trackedEntry.sessionId = sessionId;

      const user = authService.verifyToken(token);
      if (!user) {
        wsMonitor.onAuthFailure('INVALID_OR_EXPIRED_TOKEN', { sessionId, roomId });
        logger.security('WS', 'WS_AUTH_FAILED', 'WebSocket authentication rejected: invalid or expired token', {
          details: { roomId, sessionId },
        });
        ws.send(JSON.stringify({ type: 'ERROR', code: 'UNAUTHORIZED', message: 'Authentication failed. Valid session token required.' }));
        ws.close(4001, 'Unauthorized');
        return false;
      }

      // Check room membership & cross-room isolation
      let resolvedRole: PlayerRole = user.defaultRole;
      if (roomId) {
        const room = roomManager.getRoom(roomId, user.id);
        if (!room) {
          wsMonitor.onAuthFailure('ROOM_NOT_FOUND', { sessionId, roomId });
          ws.send(JSON.stringify({ type: 'ERROR', code: 'NOT_FOUND', message: 'Exercise room not found.' }));
          ws.close(4004, 'Room Not Found');
          return false;
        }

        const member = room.members.find((m) => m.userId === user.id);
        const isCreatorOrStaff =
          room.creatorId === user.id || user.systemRole === 'INSTRUCTOR' || user.systemRole === 'ADMIN';

        if (!member && !isCreatorOrStaff) {
          wsMonitor.onAuthFailure('CROSS_ROOM_DENIED', { sessionId, roomId });
          logger.security('WS', 'WS_CROSS_ROOM_DENIED', 'Blocked non-member WebSocket join to exercise room', {
            details: { userId: user.id, roomId },
          });
          ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: 'Cross-room access denied: not a member of this room.' }));
          ws.close(4003, 'Forbidden');
          return false;
        }

        if (member) {
          resolvedRole = member.assignedRole;
        } else if (room.creatorId === user.id || user.systemRole === 'INSTRUCTOR') {
          resolvedRole = 'WHITE_CELL_DIRECTOR';
        }
        if (!sessionId && room.sessionId) {
          sessionId = room.sessionId;
          trackedEntry.sessionId = sessionId;
        }
      }

      // Check session membership & resolve server-verified role
      if (sessionId) {
        const access = resolveSessionAccess(user, sessionId);
        if (!access.allowed) {
          wsMonitor.onAuthFailure('CROSS_SESSION_DENIED', { sessionId, roomId });
          logger.security('WS', 'WS_CROSS_SESSION_DENIED', 'Blocked unauthorized WebSocket session subscription', {
            sessionId,
            details: { userId: user.id, reason: access.reason },
          });
          ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: access.reason || 'Session access denied.' }));
          ws.close(4003, 'Forbidden');
          return false;
        }
        resolvedRole = access.effectiveRole;
      }

      if (user.systemRole === 'OBSERVER') {
        resolvedRole = 'OBSERVER';
      }

      authenticatedUser = user;
      activeToken = token;
      verifiedRole = resolvedRole;
      clientKey = `${user.id}-${verifiedRole}-${Math.random().toString(36).substring(2, 7)}`;

      if (authTimeout) {
        clearTimeout(authTimeout);
        authTimeout = null;
      }

      // Deduplicate stale unclosed sockets when same user reconnects into same room/session
      if (roomId) {
        let roomMap = roomSockets.get(roomId);
        if (!roomMap) {
          roomMap = new Map();
          roomSockets.set(roomId, roomMap);
        }
        if (isReconnect) {
          for (const [oldKey, oldClient] of [...roomMap.entries()]) {
            if (oldClient.userId === user.id && oldClient.role === verifiedRole) {
              oldClient.forceClose(4009, 'Superseded by reconnecting session');
            }
          }
        }
        roomMap.set(clientKey, {
          ws,
          userId: user.id,
          role: verifiedRole,
          forceClose: trackedEntry.forceClose,
        });
        roomManager.recordSocketConnect(roomId, user.id, clientKey);

        broadcastToRoom(roomId, {
          type: 'ROOM_PRESENCE_UPDATE',
          roomId,
          userId: user.id,
          isOnline: true,
          timestamp: Date.now(),
        });
      }

      const activeSess = sessionId ? sessionManager.getSession(sessionId) : null;
      if (sessionId && activeSess) {
        if (isReconnect) {
          for (const [oldKey, oldClient] of [...activeSess.clients.entries()]) {
            if (oldClient.userId === user.id && oldClient.role === verifiedRole) {
              sessionManager.removeClient(sessionId, oldKey);
              try {
                oldClient.ws.close(4009, 'Superseded by reconnect');
              } catch {}
            }
          }
        }
        sessionManager.addClient(sessionId, clientKey, {
          userId: user.id,
          role: verifiedRole,
          ws,
        });
      }

      isRegistered = true;
      wsMonitor.onConnect(isReconnect);

      logger.info('WS', 'WS_CONNECTED', `Authenticated WebSocket connection for ${user.username} as ${verifiedRole}`, {
        sessionId: sessionId || undefined,
        details: { userId: user.id, roomId, role: verifiedRole, isReconnect },
      });

      ws.send(JSON.stringify({
        type: 'AUTH_SUCCESS',
        userId: user.id,
        displayName: user.displayName,
        rank: user.rank,
        role: verifiedRole,
        systemRole: user.systemRole,
        roomId: roomId || null,
        sessionId: sessionId || null,
        reconnectRecovered: isReconnect,
        activeTick: activeSess ? activeSess.engine.getCurrentTick() : 0,
        sessionStatus: activeSess ? activeSess.status : null,
        serverSeq: activeSess ? activeSess.nextServerSeq : 0,
        timestamp: Date.now(),
      }));

      return true;
    };

    if (initialToken) {
      completeHandshake(initialToken);
    } else {
      authTimeout = setTimeout(() => {
        if (!isRegistered) {
          wsMonitor.onAuthFailure('AUTH_TIMEOUT', { sessionId, roomId });
          ws.send(JSON.stringify({ type: 'ERROR', code: 'UNAUTHORIZED', message: 'WebSocket authentication timeout.' }));
          ws.close(4001, 'Authentication timeout');
        }
      }, 5000);
    }

    ws.on('message', (data: Buffer | string) => {
      trackedEntry.isAlive = true;
      try {
        const raw = data.toString();
        if (raw.length > 65536) {
          ws.send(JSON.stringify({ type: 'ERROR', code: 'PAYLOAD_TOO_LARGE', message: 'Message exceeds maximum size limit.' }));
          return;
        }
        const payload = JSON.parse(raw);
        if (!payload || typeof payload !== 'object' || typeof payload.type !== 'string') {
          ws.send(JSON.stringify({ type: 'ERROR', code: 'INVALID_PAYLOAD', message: 'Invalid WebSocket message format.' }));
          return;
        }

        if (payload.type === 'AUTH') {
          if (isRegistered) {
            ws.send(JSON.stringify({ type: 'AUTH_SUCCESS', userId: authenticatedUser?.id, role: verifiedRole }));
            return;
          }
          if (typeof payload.token !== 'string' || !payload.token) {
            wsMonitor.onAuthFailure('MISSING_TOKEN', { sessionId, roomId });
            ws.send(JSON.stringify({ type: 'ERROR', code: 'UNAUTHORIZED', message: 'Valid token required.' }));
            ws.close(4001, 'Unauthorized');
            return;
          }
          completeHandshake(payload.token, payload.roomId, payload.sessionId, Boolean(payload.reconnect));
          return;
        }

        if (!isRegistered || !authenticatedUser || !activeToken) {
          ws.send(JSON.stringify({ type: 'ERROR', code: 'UNAUTHORIZED', message: 'Authenticate before sending commands.' }));
          return;
        }

        if (!wsMessageRateLimiter.attempt(clientKey!)) {
          ws.send(JSON.stringify({ type: 'ERROR', code: 'RATE_LIMITED', message: 'WebSocket rate limit exceeded.' }));
          return;
        }

        const stillValidUser = authService.verifyToken(activeToken);
        if (!stillValidUser) {
          wsMonitor.onAuthFailure('SESSION_EXPIRED', { sessionId, roomId });
          logger.security('WS', 'WS_SESSION_EXPIRED', 'Closing WebSocket because authentication token expired or was revoked', {
            sessionId: sessionId || undefined,
            details: { userId: authenticatedUser.id },
          });
          ws.send(JSON.stringify({ type: 'ERROR', code: 'SESSION_EXPIRED', message: 'Authentication session expired or revoked.' }));
          ws.close(4001, 'Session expired');
          return;
        }

        const activeSessionId = sessionId || (roomId ? roomManager.getRoom(roomId, authenticatedUser.id)?.sessionId : null);
        const session = activeSessionId ? sessionManager.getSession(activeSessionId) : null;
        const clientEventId = typeof payload.clientEventId === 'string' && payload.clientEventId.trim()
          ? payload.clientEventId.trim().slice(0, 128)
          : null;

        switch (payload.type) {
          case 'PING':
            ws.send(JSON.stringify({
              type: 'PONG',
              clientEventId,
              tick: session ? session.engine.getCurrentTick() : 0,
              serverSeq: session ? session.nextServerSeq : 0,
              timestamp: Date.now(),
            }));
            break;

          case 'REQUEST_SYNC':
            if (activeSessionId && session) {
              sessionManager.sendStateToClient(session, {
                userId: authenticatedUser.id,
                role: verifiedRole,
                ws,
              });
              if (clientEventId) {
                ws.send(JSON.stringify({
                  type: 'ACK',
                  clientEventId,
                  action: 'REQUEST_SYNC',
                  serverSeq: session.nextServerSeq,
                  timestamp: Date.now(),
                }));
              }
            }
            break;

          case 'SIM_START': {
            const perm = checkPermission(stillValidUser, 'START_EXERCISE', { assignedRole: verifiedRole });
            if (!perm.allowed) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: perm.reason }));
              return;
            }
            if (activeSessionId) {
              sessionManager.startSession(activeSessionId);
              authService.logAudit(stillValidUser.id, 'SESSION_STARTED', 'SESSION', activeSessionId, { via: 'WS' }, undefined, {
                actorRole: verifiedRole,
                sessionId: activeSessionId,
                roomId,
              });
              if (roomId) {
                broadcastToRoom(roomId, { type: 'EXERCISE_STATUS', status: 'RUNNING', sessionId: activeSessionId });
              }
              if (clientEventId) {
                ws.send(JSON.stringify({ type: 'ACK', clientEventId, action: 'SIM_START', serverSeq: session?.nextServerSeq || 0, timestamp: Date.now() }));
              }
            }
            break;
          }

          case 'SIM_PAUSE': {
            const perm = checkPermission(stillValidUser, 'PAUSE_EXERCISE', { assignedRole: verifiedRole });
            if (!perm.allowed) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: perm.reason }));
              return;
            }
            if (activeSessionId) {
              sessionManager.pauseSession(activeSessionId);
              authService.logAudit(stillValidUser.id, 'SESSION_PAUSED', 'SESSION', activeSessionId, { via: 'WS' }, undefined, {
                actorRole: verifiedRole,
                sessionId: activeSessionId,
                roomId,
              });
              if (roomId) {
                broadcastToRoom(roomId, { type: 'EXERCISE_STATUS', status: 'PAUSED', sessionId: activeSessionId });
              }
              if (clientEventId) {
                ws.send(JSON.stringify({ type: 'ACK', clientEventId, action: 'SIM_PAUSE', serverSeq: session?.nextServerSeq || 0, timestamp: Date.now() }));
              }
            }
            break;
          }

          case 'SIM_STEP': {
            const perm = checkPermission(stillValidUser, 'STEP_EXERCISE', { assignedRole: verifiedRole });
            if (!perm.allowed) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: perm.reason }));
              return;
            }
            if (activeSessionId) {
              sessionManager.stepSession(activeSessionId);
              if (clientEventId) {
                ws.send(JSON.stringify({ type: 'ACK', clientEventId, action: 'SIM_STEP', serverSeq: session?.nextServerSeq || 0, timestamp: Date.now() }));
              }
            }
            break;
          }

          case 'SET_TICK_RATE': {
            const perm = checkPermission(stillValidUser, 'SET_SPEED', { assignedRole: verifiedRole });
            if (!perm.allowed) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: perm.reason }));
              return;
            }
            const rate = Number(payload.tickRateMs);
            if (!Number.isFinite(rate) || rate < 100 || rate > 10000) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'VALIDATION_ERROR', message: 'tickRateMs must be between 100 and 10000.' }));
              return;
            }
            if (activeSessionId) {
              sessionManager.setTickRate(activeSessionId, rate);
              auditService.record({
                actorUserId: stillValidUser.id,
                actorRole: verifiedRole,
                action: 'SIM_CONFIG_UPDATED',
                resourceType: 'SESSION',
                resourceId: activeSessionId,
                sessionId: activeSessionId,
                roomId,
                result: 'SUCCESS',
                classification: 'INSTRUCTOR_ONLY',
                details: { tickRateMs: rate, via: 'WS' },
              });
            }
            break;
          }

          case 'INJECT_EVENT': {
            const perm = checkPermission(stillValidUser, 'TRIGGER_INJECT', { assignedRole: verifiedRole });
            if (!perm.allowed) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: perm.reason }));
              return;
            }
            if (!payload.inject || typeof payload.inject !== 'object' || typeof payload.inject.type !== 'string') {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'VALIDATION_ERROR', message: 'Valid inject payload with type is required.' }));
              return;
            }
            if (activeSessionId) {
              sessionManager.injectEvent(activeSessionId, payload.inject);
              auditService.record({
                actorUserId: stillValidUser.id,
                actorRole: verifiedRole,
                action: 'INSTRUCTOR_INTERVENTION',
                resourceType: 'SESSION',
                resourceId: activeSessionId,
                sessionId: activeSessionId,
                roomId,
                result: 'SUCCESS',
                classification: 'INSTRUCTOR_ONLY',
                details: { injectType: payload.inject.type, via: 'WS' },
              });
            }
            break;
          }

          case 'SUBMIT_DECISION': {
            const perm = checkPermission(stillValidUser, 'SUBMIT_ORDER', { assignedRole: verifiedRole });
            if (!perm.allowed) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: perm.reason }));
              return;
            }
            if (!payload.decision || typeof payload.decision !== 'object' || !payload.decision.rationale) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'VALIDATION_ERROR', message: 'Valid decision payload with rationale required.' }));
              return;
            }
            if (!decisionRateLimiter.attempt(`${stillValidUser.id}:${activeSessionId || 'global'}`)) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'RATE_LIMITED', message: 'Decision submission rate limit exceeded.' }));
              return;
            }
            if (activeSessionId && session) {
              if (clientEventId) {
                const cached = getIdempotentRecord(activeSessionId, 'DECISION', clientEventId);
                if (cached) {
                  wsMonitor.onDuplicatePrevented();
                  ws.send(JSON.stringify({
                    type: 'ACK',
                    clientEventId,
                    action: 'SUBMIT_DECISION',
                    deduplicated: true,
                    result: cached,
                    serverSeq: session.nextServerSeq,
                    timestamp: Date.now(),
                  }));
                  return;
                }
              }

              const decisionRecord = {
                ...payload.decision,
                id: 'dec-' + Math.random().toString(36).substring(2, 9),
                userId: stillValidUser.id,
                role: verifiedRole,
                sessionId: activeSessionId,
                tick: session.engine.getCurrentTick(),
                createdAt: new Date().toISOString(),
              };
              sessionManager.submitDecision(activeSessionId, decisionRecord);
              const ackResult = { success: true, decision: decisionRecord };
              if (clientEventId) {
                saveIdempotentRecord(activeSessionId, 'DECISION', clientEventId, stillValidUser.id, ackResult);
              }
              ws.send(JSON.stringify({
                type: 'ACK',
                clientEventId,
                action: 'SUBMIT_DECISION',
                deduplicated: false,
                result: ackResult,
                serverSeq: session.nextServerSeq,
                timestamp: Date.now(),
              }));
            }
            break;
          }

          case 'SEND_MESSAGE': {
            const perm = checkPermission(stillValidUser, 'SEND_MESSAGE', { assignedRole: verifiedRole });
            if (!perm.allowed) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: perm.reason }));
              return;
            }
            if (!payload.message || typeof payload.message !== 'object' || !payload.message.toRole || !payload.message.content) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'VALIDATION_ERROR', message: 'Valid message with toRole and content required.' }));
              return;
            }
            if (!messageRateLimiter.attempt(`${stillValidUser.id}:${activeSessionId || 'global'}`)) {
              ws.send(JSON.stringify({ type: 'ERROR', code: 'RATE_LIMITED', message: 'Message rate limit exceeded.' }));
              return;
            }
            if (activeSessionId && session) {
              if (clientEventId) {
                const cached = getIdempotentRecord(activeSessionId, 'MESSAGE', clientEventId);
                if (cached) {
                  wsMonitor.onDuplicatePrevented();
                  ws.send(JSON.stringify({
                    type: 'ACK',
                    clientEventId,
                    action: 'SEND_MESSAGE',
                    deduplicated: true,
                    result: cached,
                    serverSeq: session.nextServerSeq,
                    timestamp: Date.now(),
                  }));
                  return;
                }
              }
              const msgId = 'msg-' + Math.random().toString(36).substring(2, 9);
              const originTick = session.engine.getCurrentTick();
              const sendRes = sessionManager.sendMessage(activeSessionId, {
                id: msgId,
                sessionId: activeSessionId,
                fromRole: verifiedRole,
                fromNodeId: verifiedRole,
                toRole: payload.message.toRole,
                toNodeId: payload.message.toRole,
                content: String(payload.message.content).trim().slice(0, 2000),
                sentAtTick: originTick,
                paceTier: payload.message.paceTier || 'PRIMARY',
                ttlTicks: typeof payload.message.ttlTicks === 'number' ? payload.message.ttlTicks : undefined,
                strictPace: Boolean(payload.message.strictPace),
              });
              const ackResult = {
                success: true,
                serverAccepted: true,
                tacticalDelivered: !sendRes.dropped && sendRes.deliveryTick <= originTick,
                status: sendRes.dropped ? 'DROPPED' : sendRes.deliveryTick > originTick ? 'IN_TRANSIT' : 'DELIVERED',
                dropReason: sendRes.reason || (sendRes.dropped ? 'RF_JAMMING' : null),
                messageId: msgId,
                ...sendRes,
              };
              if (clientEventId) {
                saveIdempotentRecord(activeSessionId, 'MESSAGE', clientEventId, stillValidUser.id, ackResult);
              }
              ws.send(JSON.stringify({
                type: 'ACK',
                clientEventId,
                action: 'SEND_MESSAGE',
                deduplicated: false,
                result: ackResult,
                serverSeq: session.nextServerSeq,
                timestamp: Date.now(),
              }));
            }
            break;
          }

          case 'SET_EMCON': {
            if (activeSessionId && session) {
              const access = resolveSessionAccess(stillValidUser, activeSessionId);
              if (
                !access.allowed ||
                (!access.isInstructorOrDirector &&
                  !checkPermission(stillValidUser, 'SUBMIT_ORDER', { assignedRole: verifiedRole }).allowed)
              ) {
                ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: 'Not permitted to change EMCON state.' }));
                return;
              }
              const nextMode = payload.emconState;
              if (!['ACTIVE', 'REDUCED', 'SILENT'].includes(nextMode)) {
                ws.send(JSON.stringify({ type: 'ERROR', code: 'VALIDATION_ERROR', message: 'emconState must be ACTIVE, REDUCED, or SILENT.' }));
                return;
              }
              sessionManager.setEmconMode(activeSessionId, nextMode, stillValidUser.id);
              if (clientEventId) {
                ws.send(JSON.stringify({ type: 'ACK', clientEventId, action: 'SET_EMCON', result: { emconState: nextMode }, serverSeq: session.nextServerSeq, timestamp: Date.now() }));
              }
            }
            break;
          }

          case 'ACK_MESSAGE': {
            if (activeSessionId && typeof payload.messageId === 'string') {
              const row = db
                .prepare('SELECT id, to_role, status FROM messages WHERE id = ? AND session_id = ?')
                .get(payload.messageId, activeSessionId) as { id: string; to_role: string; status: string } | undefined;
              if (!row) {
                ws.send(JSON.stringify({ type: 'ERROR', code: 'NOT_FOUND', message: 'Message not found.' }));
                return;
              }
              if (verifiedRole === 'OBSERVER' || (verifiedRole !== 'WHITE_CELL_DIRECTOR' && row.to_role !== 'ALL' && row.to_role !== verifiedRole)) {
                ws.send(JSON.stringify({ type: 'ERROR', code: 'FORBIDDEN', message: 'Not authorized to acknowledge this message.' }));
                return;
              }
              if (row.status !== 'DROPPED' && row.status !== 'EXPIRED') {
                const ackAt = new Date().toISOString();
                db.prepare('UPDATE messages SET acknowledged_at = COALESCE(acknowledged_at, ?), acknowledged_by = COALESCE(acknowledged_by, ?) WHERE id = ? AND session_id = ?')
                  .run(ackAt, stillValidUser.id, payload.messageId, activeSessionId);
                ws.send(JSON.stringify({ type: 'ACK', clientEventId, action: 'ACK_MESSAGE', messageId: payload.messageId, acknowledgedAt: ackAt, timestamp: Date.now() }));
              }
            }
            break;
          }

          case 'GET_ROSTER':
            if (roomId) {
              const currentRoom = roomManager.getRoom(roomId, authenticatedUser.id);
              ws.send(JSON.stringify({
                type: 'ROOM_ROSTER',
                room: currentRoom,
              }));
            }
            break;

          default:
            ws.send(JSON.stringify({ type: 'ERROR', code: 'UNKNOWN_MESSAGE', message: `Unsupported message type: ${payload.type}` }));
        }
      } catch (err) {
        logger.warn('WS', 'WS_MESSAGE_ERROR', 'Error processing WebSocket message', {
          sessionId: sessionId || undefined,
          details: toSafeErrorDetails(err),
        });
        try {
          ws.send(JSON.stringify({ type: 'ERROR', code: 'BAD_MESSAGE', message: 'Malformed WebSocket message.' }));
        } catch {}
      }
    });

    ws.on('close', cleanupConnection);
    ws.on('error', (err) => {
      logger.warn('WS', 'WS_SOCKET_ERROR', 'WebSocket transport error', {
        sessionId: sessionId || undefined,
        details: toSafeErrorDetails(err),
      });
      cleanupConnection();
    });
  });
}
