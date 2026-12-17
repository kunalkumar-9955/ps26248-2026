import { db } from './db.js';
import { sessionManager } from './session_manager.js';
import { scenarioManager } from './scenario_manager.js';
import { authService } from './auth/service.js';
import { checkPermission, type AuthUser } from './auth/permissions.js';
import type { PlayerRole } from '@ps26248/schema';
import crypto from 'node:crypto';

export interface RoomMemberRecord {
  id: string;
  roomId: string;
  userId: string;
  username: string;
  displayName: string;
  rank: string;
  assignedRole: PlayerRole;
  isReady: boolean;
  isOnline: boolean;
  joinedAt: string;
}

export interface RoomRecord {
  id: string;
  name: string;
  joinCode: string;
  creatorId: string;
  creatorName: string;
  scenarioId: string;
  scenarioTitle: string;
  curriculumId?: string | null;
  curriculumVersion?: number | null;
  exerciseId?: string | null;
  sessionId: string | null;
  status: 'LOBBY' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'CLOSED';
  participantLimit: number;
  members: RoomMemberRecord[];
  createdAt: string;
  updatedAt: string;
}

export class RoomManager {
  // Presence: roomId -> (userId -> Set of active socket IDs)
  private socketPresence = new Map<string, Map<string, Set<string>>>();
  private userLastSeen = new Map<string, number>();

  /**
   * Generate an uppercase human-readable military tactical join code (e.g. 'BRAVO-749', 'TRIDENT-312').
   */
  public generateJoinCode(): string {
    const prefixes = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA', 'EAGLE', 'FALCON', 'TIGER', 'TRIDENT', 'VIKRAM', 'GARUDA'];
    const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
    const num = Math.floor(100 + Math.random() * 900);
    return `${prefix}-${num}`;
  }

  /**
   * Create a new exercise room.
   */
  public createRoom(
    creator: AuthUser,
    name: string,
    scenarioId: string,
    participantLimit = 8,
    trainingContext?: { curriculumId?: string | null | undefined; curriculumVersion?: number | null | undefined; exerciseId?: string | null | undefined }
  ): RoomRecord {
    const perm = checkPermission(creator, 'CREATE_ROOM');
    if (!perm.allowed) {
      throw new Error(perm.reason || 'Unauthorized to create exercise room');
    }

    const roomId = `rm-${crypto.randomUUID().substring(0, 8)}`;
    let joinCode = this.generateJoinCode();

    // Ensure join code uniqueness
    while (db.prepare('SELECT id FROM rooms WHERE join_code = ?').get(joinCode)) {
      joinCode = this.generateJoinCode();
    }

    const now = new Date().toISOString();

    let resolvedExerciseId = trainingContext?.exerciseId || null;
    if (!resolvedExerciseId) {
      const exRow = db.prepare('SELECT id FROM training_exercises WHERE scenario_id = ? LIMIT 1').get(scenarioId) as { id: string } | undefined;
      if (exRow) resolvedExerciseId = exRow.id;
    }

    db.prepare(`
      INSERT INTO rooms (id, name, join_code, creator_id, scenario_id, curriculum_id, curriculum_version, exercise_id, status, participant_limit, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'LOBBY', ?, ?, ?)
    `).run(
      roomId,
      name,
      joinCode,
      creator.id,
      scenarioId,
      trainingContext?.curriculumId || null,
      trainingContext?.curriculumVersion || null,
      resolvedExerciseId,
      participantLimit,
      now,
      now
    );

    // Add creator as initial member with WHITE_CELL_DIRECTOR role
    const memberId = `mem-${crypto.randomUUID().substring(0, 8)}`;
    db.prepare(`
      INSERT INTO room_members (id, room_id, user_id, assigned_role, is_ready, joined_at, updated_at)
      VALUES (?, ?, ?, 'WHITE_CELL_DIRECTOR', 1, ?, ?)
    `).run(memberId, roomId, creator.id, now, now);

    authService.logAudit(creator.id, 'ROOM_CREATED', 'ROOM', roomId, { name, joinCode, scenarioId });

    return this.getRoom(roomId, creator.id)!;
  }

  /**
   * Retrieve a room by ID with all member records and presence states.
   */
  public getRoom(roomId: string, requestingUserId?: string): RoomRecord | null {
    const row = db.prepare(`
      SELECT r.*, u.display_name as creator_name
      FROM rooms r
      JOIN users u ON r.creator_id = u.id
      WHERE r.id = ?
    `).get(roomId) as any;

    if (!row) return null;

    const memberRows = db.prepare(`
      SELECT rm.id, rm.room_id, rm.user_id, rm.assigned_role, rm.is_ready, rm.joined_at,
             u.username, u.display_name, u.rank
      FROM room_members rm
      JOIN users u ON rm.user_id = u.id
      WHERE rm.room_id = ?
      ORDER BY rm.joined_at ASC
    `).all(roomId) as any[];

    const roomPresence = this.socketPresence.get(roomId);

    const members: RoomMemberRecord[] = memberRows.map((m) => {
      const activeSockets = roomPresence?.get(m.user_id);
      const isOnline = !!(activeSockets && activeSockets.size > 0);
      return {
        id: m.id,
        roomId: m.room_id,
        userId: m.user_id,
        username: m.username,
        displayName: m.display_name,
        rank: m.rank,
        assignedRole: m.assigned_role as PlayerRole,
        isReady: Boolean(m.is_ready),
        isOnline,
        joinedAt: m.joined_at,
      };
    });

    const isMemberOrCreator = requestingUserId && (
      row.creator_id === requestingUserId || members.some((m) => m.userId === requestingUserId)
    );

    const resolvedScenario = scenarioManager.getScenario(row.scenario_id);
    const scenarioTitle = resolvedScenario?.name || row.scenario_id;

    return {
      id: row.id,
      name: row.name,
      joinCode: isMemberOrCreator ? row.join_code : '******',
      creatorId: row.creator_id,
      creatorName: row.creator_name,
      scenarioId: row.scenario_id,
      scenarioTitle,
      curriculumId: row.curriculum_id || null,
      curriculumVersion: row.curriculum_version || null,
      exerciseId: row.exercise_id || null,
      sessionId: row.session_id,
      status: row.status,
      participantLimit: row.participant_limit,
      members,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  /**
   * Look up room record by join code.
   */
  public getRoomByJoinCode(code: string): any {
    return db.prepare('SELECT * FROM rooms WHERE UPPER(join_code) = UPPER(?)').get(code);
  }

  /**
   * List rooms accessible to an officer.
   */
  public listRooms(requestingUser: AuthUser): Array<Omit<RoomRecord, 'joinCode'> & { joinCode?: string }> {
    const rows = db.prepare(`
      SELECT r.*, u.display_name as creator_name
      FROM rooms r
      JOIN users u ON r.creator_id = u.id
      WHERE r.status != 'CLOSED'
      ORDER BY r.created_at DESC
    `).all() as any[];

    return rows.map((r) => {
      const room = this.getRoom(r.id, requestingUser.id)!;
      const isMember = room.members.some((m) => m.userId === requestingUser.id) || r.creator_id === requestingUser.id;
      return {
        ...room,
        joinCode: isMember ? r.join_code : undefined,
      };
    });
  }

  /**
   * Join an exercise room using its join code.
   */
  public joinRoomByCode(joinCode: string, user: AuthUser): RoomRecord {
    const cleanCode = joinCode.trim().toUpperCase();
    const roomRow = db.prepare('SELECT * FROM rooms WHERE UPPER(join_code) = UPPER(?)').get(cleanCode) as any;

    if (!roomRow) {
      throw new Error('Invalid join code. Exercise room not found.');
    }

    if (roomRow.status === 'CLOSED') {
      throw new Error('This exercise room has been closed.');
    }

    // Check if already a member (reconnect or re-entry)
    const existingMember = db.prepare('SELECT * FROM room_members WHERE room_id = ? AND user_id = ?')
      .get(roomRow.id, user.id) as any;

    if (existingMember) {
      return this.getRoom(roomRow.id, user.id)!;
    }

    // Check capacity
    const currentCount = db.prepare('SELECT COUNT(*) as count FROM room_members WHERE room_id = ?')
      .get(roomRow.id) as { count: number };

    if (currentCount && currentCount.count >= roomRow.participant_limit) {
      throw new Error('Exercise room is at maximum participant capacity.');
    }

    // Auto-assign available tactical role or fallback to OBSERVER
    const assignedRoles = (db.prepare('SELECT assigned_role FROM room_members WHERE room_id = ?')
      .all(roomRow.id) as Array<{ assigned_role: string }>).map((r) => r.assigned_role);

    const availableTraineeRoles: PlayerRole[] = [
      'HQ_COMMANDER',
      'LAND_COMMANDER',
      'AIR_CONTROLLER',
      'MARITIME_OFFICER',
      'CYBER_EW_SPECIALIST',
    ];

    let allocatedRole: PlayerRole = 'OBSERVER';
    if (user.systemRole !== 'OBSERVER') {
      for (const r of availableTraineeRoles) {
        if (!assignedRoles.includes(r)) {
          allocatedRole = r;
          break;
        }
      }
    }

    const memberId = `mem-${crypto.randomUUID().substring(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO room_members (id, room_id, user_id, assigned_role, is_ready, joined_at, updated_at)
      VALUES (?, ?, ?, ?, 0, ?, ?)
    `).run(memberId, roomRow.id, user.id, allocatedRole, now, now);

    authService.logAudit(user.id, 'ROOM_JOINED', 'ROOM', roomRow.id, { role: allocatedRole });

    return this.getRoom(roomRow.id, user.id)!;
  }

  /**
   * Assign or change a participant's operational role.
   */
  public assignMemberRole(
    roomId: string,
    actor: AuthUser,
    targetUserId: string,
    newRole: PlayerRole
  ): RoomRecord {
    const room = this.getRoom(roomId, actor.id);
    if (!room) throw new Error('Room not found');

    const perm = checkPermission(actor, 'ASSIGN_ROLE', { isRoomCreator: room.creatorId === actor.id });
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to assign participant roles');

    // Ensure only one participant has WHITE_CELL_DIRECTOR unless specified
    if (newRole === 'WHITE_CELL_DIRECTOR' && actor.id !== targetUserId && room.creatorId !== targetUserId) {
      const existingDirector = room.members.find((m) => m.assignedRole === 'WHITE_CELL_DIRECTOR');
      if (existingDirector && existingDirector.userId !== targetUserId) {
        throw new Error('White Cell Director is already assigned to the exercise controller');
      }
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE room_members
      SET assigned_role = ?, updated_at = ?
      WHERE room_id = ? AND user_id = ?
    `).run(newRole, now, roomId, targetUserId);

    authService.logAudit(actor.id, 'ROLE_ASSIGNED', 'ROOM', roomId, { targetUserId, newRole });

    return this.getRoom(roomId, actor.id)!;
  }

  /**
   * Set participant readiness status.
   */
  public setReady(roomId: string, user: AuthUser, isReady: boolean): RoomRecord {
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE room_members
      SET is_ready = ?, updated_at = ?
      WHERE room_id = ? AND user_id = ?
    `).run(isReady ? 1 : 0, now, roomId, user.id);

    return this.getRoom(roomId, user.id)!;
  }

  /**
   * Remove or kick a member from the room.
   */
  public kickMember(roomId: string, actor: AuthUser, targetUserId: string): RoomRecord {
    const room = this.getRoom(roomId, actor.id);
    if (!room) throw new Error('Room not found');

    const perm = checkPermission(actor, 'KICK_MEMBER', { isRoomCreator: room.creatorId === actor.id });
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to remove participants');

    if (targetUserId === room.creatorId) {
      throw new Error('Cannot remove the room creator');
    }

    db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(roomId, targetUserId);
    authService.logAudit(actor.id, 'MEMBER_KICKED', 'ROOM', roomId, { targetUserId });

    return this.getRoom(roomId, actor.id)!;
  }

  /**
   * Leave a room.
   */
  public leaveRoom(roomId: string, user: AuthUser): void {
    const room = this.getRoom(roomId, user.id);
    if (!room) return;

    db.prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ?').run(roomId, user.id);
    authService.logAudit(user.id, 'ROOM_LEFT', 'ROOM', roomId);

    // If room is empty or creator left in LOBBY, mark room CLOSED
    const remaining = db.prepare('SELECT COUNT(*) as count FROM room_members WHERE room_id = ?')
      .get(roomId) as { count: number };

    if (!remaining || remaining.count === 0) {
      db.prepare("UPDATE rooms SET status = 'CLOSED' WHERE id = ?").run(roomId);
    }
  }

  /**
   * Start the exercise in this room. Creates and binds the simulation session.
   */
  public startRoomExercise(roomId: string, actor: AuthUser): { room: RoomRecord; sessionId: string } {
    const room = this.getRoom(roomId, actor.id);
    if (!room) throw new Error('Room not found');

    const perm = checkPermission(actor, 'START_EXERCISE', { isRoomCreator: room.creatorId === actor.id });
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to start simulation exercise');

    if (room.status !== 'LOBBY' && room.status !== 'PAUSED') {
      throw new Error(`Cannot start exercise from status ${room.status}`);
    }

    let sessionId = room.sessionId;

    if (!sessionId) {
      // Create new linked simulation session
      const newSession = sessionManager.createSession({
        name: room.name,
        scenarioId: room.scenarioId,
        createdBy: actor.displayName,
        curriculumId: room.curriculumId || null,
        curriculumVersion: room.curriculumVersion || null,
        exerciseId: room.exerciseId || null,
      });
      sessionId = newSession.id;

      // Register all room members into session_participants
      const insertParticipant = db.prepare(`
        INSERT INTO session_participants (id, session_id, user_id, role, joined_at, is_active)
        VALUES (?, ?, ?, ?, ?, 1)
      `);

      const now = new Date().toISOString();
      for (const m of room.members) {
        insertParticipant.run(`sp-${crypto.randomUUID().substring(0, 8)}`, sessionId, m.userId, m.assignedRole, now);
      }

      // Update room with session ID and status RUNNING
      db.prepare(`
        UPDATE rooms
        SET session_id = ?, status = 'RUNNING', updated_at = ?
        WHERE id = ?
      `).run(sessionId, now, roomId);

      // Start the simulation session
      sessionManager.startSession(sessionId);
    } else {
      // Resume existing session
      db.prepare("UPDATE rooms SET status = 'RUNNING', updated_at = ? WHERE id = ?")
        .run(new Date().toISOString(), roomId);
      sessionManager.startSession(sessionId);
    }

    authService.logAudit(actor.id, 'EXERCISE_STARTED', 'ROOM', roomId, { sessionId });

    return {
      room: this.getRoom(roomId, actor.id)!,
      sessionId,
    };
  }

  /**
   * Pause exercise in this room.
   */
  public pauseRoomExercise(roomId: string, actor: AuthUser): RoomRecord {
    const room = this.getRoom(roomId, actor.id);
    if (!room) throw new Error('Room not found');

    const perm = checkPermission(actor, 'PAUSE_EXERCISE', { isRoomCreator: room.creatorId === actor.id });
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to pause exercise');

    if (room.sessionId) {
      sessionManager.pauseSession(room.sessionId);
    }

    db.prepare("UPDATE rooms SET status = 'PAUSED', updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), roomId);

    authService.logAudit(actor.id, 'EXERCISE_PAUSED', 'ROOM', roomId);

    return this.getRoom(roomId, actor.id)!;
  }

  /**
   * Close this exercise room without deleting historical records.
   */
  public closeRoom(roomId: string, actor: AuthUser): void {
    const room = this.getRoom(roomId, actor.id);
    if (!room) throw new Error('Room not found');

    const perm = checkPermission(actor, 'CLOSE_ROOM', { isRoomCreator: room.creatorId === actor.id });
    if (!perm.allowed) throw new Error(perm.reason || 'Unauthorized to close room');

    if (room.sessionId) {
      sessionManager.pauseSession(room.sessionId);
    }

    db.prepare("UPDATE rooms SET status = 'CLOSED', updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), roomId);

    authService.logAudit(actor.id, 'ROOM_CLOSED', 'ROOM', roomId);
  }

  // ─── Presence Management ───────────────────────────────────────────────────

  public recordSocketConnect(roomId: string, userId: string, socketId: string): void {
    let roomMap = this.socketPresence.get(roomId);
    if (!roomMap) {
      roomMap = new Map();
      this.socketPresence.set(roomId, roomMap);
    }

    let userSockets = roomMap.get(userId);
    if (!userSockets) {
      userSockets = new Set();
      roomMap.set(userId, userSockets);
    }

    userSockets.add(socketId);
    if (this.userLastSeen.size > 5000) {
      const oldest = this.userLastSeen.keys().next().value;
      if (oldest) this.userLastSeen.delete(oldest);
    }
    this.userLastSeen.set(userId, Date.now());
  }

  public recordSocketDisconnect(roomId: string, userId: string, socketId: string): void {
    const roomMap = this.socketPresence.get(roomId);
    if (!roomMap) return;

    const userSockets = roomMap.get(userId);
    if (userSockets) {
      userSockets.delete(socketId);
      if (userSockets.size === 0) {
        roomMap.delete(userId);
      }
    }
    if (roomMap.size === 0) {
      this.socketPresence.delete(roomId);
    }

    this.userLastSeen.set(userId, Date.now());
  }

  public isUserOnline(roomId: string, userId: string): boolean {
    const roomMap = this.socketPresence.get(roomId);
    if (!roomMap) return false;
    const userSockets = roomMap.get(userId);
    return !!(userSockets && userSockets.size > 0);
  }

  public getActivePresenceSummary(): { activeRoomsCount: number; onlineParticipantsCount: number; roomPresence: Array<{ roomId: string; onlineUserIds: string[] }> } {
    const roomPresence: Array<{ roomId: string; onlineUserIds: string[] }> = [];
    const uniqueUsers = new Set<string>();
    for (const [roomId, userMap] of this.socketPresence) {
      const onlineIds: string[] = [];
      for (const [userId, sockets] of userMap) {
        if (sockets.size > 0) {
          onlineIds.push(userId);
          uniqueUsers.add(userId);
        }
      }
      if (onlineIds.length > 0) {
        roomPresence.push({ roomId, onlineUserIds: onlineIds });
      }
    }
    return {
      activeRoomsCount: roomPresence.length,
      onlineParticipantsCount: uniqueUsers.size,
      roomPresence,
    };
  }
}

export const roomManager = new RoomManager();
