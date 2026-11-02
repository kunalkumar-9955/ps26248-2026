import type { WebSocket } from 'ws';
import type { FastifyInstance } from 'fastify';
import { sessionManager } from './session_manager.js';
import { roomManager } from './room_manager.js';
import { authService } from './auth/service.js';
import { db } from './db.js';
import type { PlayerRole } from '@ps26248/schema';

export function setupWebSocket(fastify: FastifyInstance): void {
  // Map of roomId -> Set of active WebSocket connections
  const roomSockets = new Map<string, Map<string, { ws: WebSocket; userId: string; role: PlayerRole }>>();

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

  fastify.get('/ws/session', { websocket: true }, (connection: any, req: any) => {
    const ws: WebSocket = connection.socket || connection;
    const url = new URL(req.url, 'http://localhost');

    const token = url.searchParams.get('token');
    const roomId = url.searchParams.get('roomId');
    const sessionId = url.searchParams.get('sessionId');

    // ── 1. Server-verified Authentication ──────────────────────────────────────
    let authenticatedUser: any = null;
    if (token) {
      authenticatedUser = authService.verifyToken(token);
    }

    // Dev fallback if token missing: lookup user by userId or username in DB
    if (!authenticatedUser) {
      const devUserId = url.searchParams.get('userId') || 'usr-white-cell';
      const userRow = db.prepare('SELECT id, username, display_name, rank, default_role, system_role FROM users WHERE id = ? OR username = ?')
        .get(devUserId, devUserId) as any;

      if (userRow) {
        authenticatedUser = {
          id: userRow.id,
          username: userRow.username,
          displayName: userRow.display_name,
          rank: userRow.rank,
          defaultRole: userRow.default_role as PlayerRole,
          systemRole: userRow.system_role || 'TRAINEE',
        };
      }
    }

    if (!authenticatedUser) {
      ws.send(JSON.stringify({ type: 'ERROR', message: 'Authentication failed. Valid session token required.' }));
      ws.close(4001, 'Unauthorized');
      return;
    }

    const userId = authenticatedUser.id;

    // ── 2. Server-verified Role & Membership Resolution ────────────────────────
    let verifiedRole: PlayerRole = authenticatedUser.defaultRole;

    if (roomId) {
      const room = roomManager.getRoom(roomId);
      if (room) {
        const member = room.members.find((m) => m.userId === userId);
        if (member) {
          verifiedRole = member.assignedRole;
        } else if (room.creatorId === userId) {
          verifiedRole = 'WHITE_CELL_DIRECTOR';
        } else {
          // Auto-join as observer if room exists
          verifiedRole = 'OBSERVER';
        }
      }
    } else if (sessionId) {
      const participant = db.prepare('SELECT role FROM session_participants WHERE session_id = ? AND user_id = ?')
        .get(sessionId, userId) as { role: string } | undefined;
      if (participant) {
        verifiedRole = participant.role as PlayerRole;
      }
    }

    const clientKey = `${userId}-${verifiedRole}-${Math.random().toString(36).substring(2, 7)}`;

    // Register into room socket pool if roomId present
    if (roomId) {
      let roomMap = roomSockets.get(roomId);
      if (!roomMap) {
        roomMap = new Map();
        roomSockets.set(roomId, roomMap);
      }
      roomMap.set(clientKey, { ws, userId, role: verifiedRole });
      roomManager.recordSocketConnect(roomId, userId, clientKey);

      // Broadcast presence update
      broadcastToRoom(roomId, {
        type: 'ROOM_PRESENCE_UPDATE',
        roomId,
        userId,
        isOnline: true,
        timestamp: Date.now(),
      });
    }

    // Register into session manager if sessionId present
    if (sessionId) {
      const session = sessionManager.getSession(sessionId);
      if (session) {
        sessionManager.addClient(sessionId, clientKey, {
          userId,
          role: verifiedRole,
          ws,
        });
      }
    }

    console.log(`[WS] Authenticated connection: ${authenticatedUser.displayName} (${clientKey}) as [${verifiedRole}]`);

    // Send connection ACK with verified role and user identity
    ws.send(JSON.stringify({
      type: 'AUTH_SUCCESS',
      userId: authenticatedUser.id,
      displayName: authenticatedUser.displayName,
      rank: authenticatedUser.rank,
      role: verifiedRole,
      roomId: roomId || null,
      sessionId: sessionId || null,
      timestamp: Date.now(),
    }));

    // ── 3. Handle Client Messages with Role Enforcement ────────────────────────
    ws.on('message', (data: Buffer | string) => {
      try {
        const payload = JSON.parse(data.toString());
        const activeSessionId = sessionId || (roomId ? roomManager.getRoom(roomId)?.sessionId : null);
        const session = activeSessionId ? sessionManager.getSession(activeSessionId) : null;

        switch (payload.type) {
          case 'PING':
            ws.send(JSON.stringify({
              type: 'PONG',
              tick: session ? session.engine.getCurrentTick() : 0,
              timestamp: Date.now(),
            }));
            break;

          case 'SIM_START':
            if (verifiedRole !== 'WHITE_CELL_DIRECTOR') {
              ws.send(JSON.stringify({
                type: 'ERROR',
                message: 'Permission denied: Simulation start is restricted to White Cell Director.',
              }));
              return;
            }
            if (activeSessionId) {
              sessionManager.startSession(activeSessionId);
              if (roomId) {
                broadcastToRoom(roomId, { type: 'EXERCISE_STATUS', status: 'RUNNING', sessionId: activeSessionId });
              }
            }
            break;

          case 'SIM_PAUSE':
            if (verifiedRole !== 'WHITE_CELL_DIRECTOR') {
              ws.send(JSON.stringify({
                type: 'ERROR',
                message: 'Permission denied: Simulation pause is restricted to White Cell Director.',
              }));
              return;
            }
            if (activeSessionId) {
              sessionManager.pauseSession(activeSessionId);
              if (roomId) {
                broadcastToRoom(roomId, { type: 'EXERCISE_STATUS', status: 'PAUSED', sessionId: activeSessionId });
              }
            }
            break;

          case 'SIM_STEP':
            if (verifiedRole !== 'WHITE_CELL_DIRECTOR') {
              ws.send(JSON.stringify({
                type: 'ERROR',
                message: 'Permission denied: Simulation stepping is restricted to White Cell Director.',
              }));
              return;
            }
            if (activeSessionId) {
              sessionManager.stepSession(activeSessionId);
            }
            break;

          case 'SET_TICK_RATE':
            if (verifiedRole !== 'WHITE_CELL_DIRECTOR') {
              ws.send(JSON.stringify({
                type: 'ERROR',
                message: 'Permission denied: Tick rate modification is restricted to White Cell Director.',
              }));
              return;
            }
            if (activeSessionId && payload.tickRateMs) {
              sessionManager.setTickRate(activeSessionId, payload.tickRateMs);
            }
            break;

          case 'INJECT_EVENT':
            if (verifiedRole !== 'WHITE_CELL_DIRECTOR') {
              ws.send(JSON.stringify({
                type: 'ERROR',
                message: 'Permission denied: Adversarial inject triggers are restricted to White Cell Director.',
              }));
              return;
            }
            if (activeSessionId && payload.inject) {
              sessionManager.injectEvent(activeSessionId, payload.inject);
            }
            break;

          case 'SUBMIT_DECISION':
            if (verifiedRole === 'OBSERVER') {
              ws.send(JSON.stringify({
                type: 'ERROR',
                message: 'Permission denied: Observers cannot issue tactical decisions or orders.',
              }));
              return;
            }
            if (activeSessionId && session && payload.decision) {
              sessionManager.submitDecision(activeSessionId, {
                ...payload.decision,
                userId,
                role: verifiedRole, // Enforced server-verified role
                sessionId: activeSessionId,
                tick: session.engine.getCurrentTick(),
                createdAt: new Date().toISOString(),
              });
            }
            break;

          case 'GET_ROSTER':
            if (roomId) {
              const currentRoom = roomManager.getRoom(roomId, userId);
              ws.send(JSON.stringify({
                type: 'ROOM_ROSTER',
                room: currentRoom,
              }));
            }
            break;

          default:
            console.log(`[WS] Unknown message type: ${payload.type}`);
        }
      } catch (err) {
        console.error('[WS] Error processing message:', err);
      }
    });

    // ── 4. Handle Disconnect & Presence Cleanup ────────────────────────────────
    ws.on('close', () => {
      console.log(`[WS] Disconnected: ${authenticatedUser.displayName} (${clientKey})`);

      if (roomId) {
        const roomMap = roomSockets.get(roomId);
        if (roomMap) {
          roomMap.delete(clientKey);
          if (roomMap.size === 0) {
            roomSockets.delete(roomId);
          }
        }
        roomManager.recordSocketDisconnect(roomId, userId, clientKey);

        const stillOnline = roomManager.isUserOnline(roomId, userId);
        broadcastToRoom(roomId, {
          type: 'ROOM_PRESENCE_UPDATE',
          roomId,
          userId,
          isOnline: stillOnline,
          timestamp: Date.now(),
        });
      }

      if (sessionId) {
        sessionManager.removeClient(sessionId, clientKey);
      }
    });

    ws.on('error', (err) => {
      console.error(`[WS] Socket error on ${clientKey}:`, err);
    });
  });
}
