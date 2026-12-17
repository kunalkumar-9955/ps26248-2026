process.env['DATABASE_PATH'] = ':memory:';

import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, db } from '../src/db.js';
import { authService } from '../src/auth/service.js';
import { roomManager } from '../src/room_manager.js';
import { sessionManager } from '../src/session_manager.js';
import { replayManager } from '../src/replay_manager.js';
import { loginRateLimiter } from '../src/auth/crypto.js';
import { checkPermission } from '../src/auth/permissions.js';

describe('Phase 4: Multiplayer Lobby, Room Management & Role Security', () => {
  beforeAll(() => {
    initDatabase();
    sessionManager.init();
  });

  describe('1. Authentication, Sessions & Rate Limiting', () => {
    it('authenticates officer with valid credentials and issues secure 24h token', () => {
      const loginResult = authService.authenticateUser({ username: 'director', password: 'dssc2026' });
      expect(loginResult).not.toBeNull();
      expect(loginResult!.user.username).toBe('director');
      expect(loginResult!.user.defaultRole).toBe('WHITE_CELL_DIRECTOR');
      expect(loginResult!.user.systemRole).toBe('INSTRUCTOR');
      expect(loginResult!.token).toBeDefined();
      expect(loginResult!.token.length).toBeGreaterThan(20);

      // Verify token
      const verified = authService.verifyToken(loginResult!.token);
      expect(verified).not.toBeNull();
      expect(verified!.id).toBe('usr-white-cell');
      expect(verified!.username).toBe('director');
    });

    it('rejects invalid credentials and revokes tokens upon logout', () => {
      const failed = authService.authenticateUser({ username: 'non_existent_officer', password: 'wrong' });
      expect(failed).toBeNull();

      const missingPwd = authService.authenticateUser({ username: 'director' });
      expect(missingPwd).toBeNull();

      const wrongPwd = authService.authenticateUser({ username: 'director', password: 'wrong-password' });
      expect(wrongPwd).toBeNull();

      // Issue token and revoke
      const login = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!;
      expect(authService.verifyToken(login.token)).not.toBeNull();

      authService.revokeToken(login.token);
      expect(authService.verifyToken(login.token)).toBeNull();
    });

    it('rate limits repeated rapid authentication attempts', () => {
      const key = 'test-ip:bad_actor';
      loginRateLimiter.reset(key);

      // 5 allowed attempts
      for (let i = 0; i < 5; i++) {
        expect(loginRateLimiter.attempt(key)).toBe(true);
      }
      // 6th attempt rate limited
      expect(loginRateLimiter.attempt(key)).toBe(false);
      expect(loginRateLimiter.isRateLimited(key)).toBe(true);
    });
  });

  describe('2. Persistent Room Management & Lifecycle', () => {
    let createdRoomId: string;
    let roomJoinCode: string;

    it('allows Instructor to create room with unique join code', () => {
      const director = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.user;
      const room = roomManager.createRoom(
        director,
        'OPERATION THAR VIGILANCE (LOBBY 1)',
        'scenario-thar-desert',
        6
      );

      expect(room.id).toBeDefined();
      expect(room.name).toBe('OPERATION THAR VIGILANCE (LOBBY 1)');
      expect(room.status).toBe('LOBBY');
      expect(room.participantLimit).toBe(6);
      expect(room.joinCode).toMatch(/^[A-Z]+-\d{3}$/);
      expect(room.members.length).toBe(1);
      expect(room.members[0].assignedRole).toBe('WHITE_CELL_DIRECTOR');

      createdRoomId = room.id;
      roomJoinCode = room.joinCode;
    });

    it('prevents standard trainees from creating rooms without instructor privilege', () => {
      const trainee = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.user;
      expect(() => {
        roomManager.createRoom(trainee, 'UNAUTHORIZED ROOM', 'scenario-thar-desert', 4);
      }).toThrow(/Only Directing Staff/);
    });

    it('allows trainees to join using join code and allocates available tactical roles', () => {
      const traineeLand = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.user;
      const traineeAir = authService.authenticateUser({ username: 'air_ctrl', password: 'dssc2026' })!.user;
      const traineeHq = authService.authenticateUser({ username: 'hq_cmd', password: 'dssc2026' })!.user;

      const roomAfterLand = roomManager.joinRoomByCode(roomJoinCode, traineeLand);
      expect(roomAfterLand.members.some((m) => m.userId === 'usr-land-cmd')).toBe(true);

      const roomAfterAir = roomManager.joinRoomByCode(roomJoinCode, traineeAir);
      expect(roomAfterAir.members.some((m) => m.userId === 'usr-air-ctrl')).toBe(true);

      const roomAfterHq = roomManager.joinRoomByCode(roomJoinCode, traineeHq);
      expect(roomAfterHq.members.some((m) => m.userId === 'usr-hq-cmd')).toBe(true);
      expect(roomAfterHq.members.length).toBe(4);
    });

    it('handles duplicate join idempotently without duplicate rows', () => {
      const traineeLandSingle = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.user;
      const room = roomManager.joinRoomByCode(roomJoinCode, traineeLandSingle);
      expect(room.members.filter((m) => m.userId === 'usr-land-cmd').length).toBe(1);
    });

    it('enforces maximum participant capacity limit', () => {
      const maritime = authService.authenticateUser({ username: 'maritime_cmd', password: 'dssc2026' })!.user;
      const cyber = authService.authenticateUser({ username: 'cyber_ew', password: 'dssc2026' })!.user;
      const observer = authService.authenticateUser({ username: 'observer', password: 'dssc2026' })!.user;

      roomManager.joinRoomByCode(roomJoinCode, maritime);
      roomManager.joinRoomByCode(roomJoinCode, cyber); // Now 6 members (capacity 6)

      expect(() => {
        roomManager.joinRoomByCode(roomJoinCode, observer);
      }).toThrow(/maximum participant capacity/);
    });

    it('allows Instructor to reallocate tactical roles to trainees', () => {
      const director = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.user;
      const updated = roomManager.assignMemberRole(createdRoomId, director, 'usr-land-cmd', 'LAND_COMMANDER');
      const landMember = updated.members.find((m) => m.userId === 'usr-land-cmd');
      expect(landMember?.assignedRole).toBe('LAND_COMMANDER');
    });

    it('prevents non-instructors from changing other participant roles', () => {
      const trainee = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.user;
      expect(() => {
        roomManager.assignMemberRole(createdRoomId, trainee, 'usr-air-ctrl', 'HQ_COMMANDER');
      }).toThrow(/Directing Staff|Unauthorized/);
    });

    it('starts exercise, initializes linked simulation session, and updates status to RUNNING', () => {
      const director = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.user;
      const startResult = roomManager.startRoomExercise(createdRoomId, director);

      expect(startResult.room.status).toBe('RUNNING');
      expect(startResult.sessionId).toBeDefined();

      const session = sessionManager.getSession(startResult.sessionId);
      expect(session).toBeDefined();
      expect(session!.status).toBe('RUNNING');
    });

    it('tracks live participant presence when sockets connect and disconnect', () => {
      expect(roomManager.isUserOnline(createdRoomId, 'usr-land-cmd')).toBe(false);

      roomManager.recordSocketConnect(createdRoomId, 'usr-land-cmd', 'sock-land-tab-1');
      expect(roomManager.isUserOnline(createdRoomId, 'usr-land-cmd')).toBe(true);

      // Multi-tab connect
      roomManager.recordSocketConnect(createdRoomId, 'usr-land-cmd', 'sock-land-tab-2');
      expect(roomManager.isUserOnline(createdRoomId, 'usr-land-cmd')).toBe(true);

      // Close tab 1 - still online due to tab 2
      roomManager.recordSocketDisconnect(createdRoomId, 'usr-land-cmd', 'sock-land-tab-1');
      expect(roomManager.isUserOnline(createdRoomId, 'usr-land-cmd')).toBe(true);

      // Close tab 2 - now offline
      roomManager.recordSocketDisconnect(createdRoomId, 'usr-land-cmd', 'sock-land-tab-2');
      expect(roomManager.isUserOnline(createdRoomId, 'usr-land-cmd')).toBe(false);
    });
  });

  describe('3. Role Authorization & Trust Boundary Enforcement', () => {
    it('strictly forbids trainees from executing adversarial injects', () => {
      const trainee = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!.user;
      const perm = checkPermission(trainee, 'TRIGGER_INJECT', { assignedRole: 'LAND_COMMANDER' });
      expect(perm.allowed).toBe(false);
      expect(perm.reason).toContain('White Cell Director');
    });

    it('strictly forbids observers from submitting decisions or orders', () => {
      const observer = authService.authenticateUser({ username: 'observer', password: 'dssc2026' })!.user;
      const perm = checkPermission(observer, 'SUBMIT_ORDER', { assignedRole: 'OBSERVER' });
      expect(perm.allowed).toBe(false);
      expect(perm.reason).toContain('read-only access');
    });

    it('strictly restricts Ground Truth retrieval to White Cell Director', () => {
      const trainee = authService.authenticateUser({ username: 'air_ctrl', password: 'dssc2026' })!.user;
      const perm = checkPermission(trainee, 'VIEW_GROUND_TRUTH', { assignedRole: 'AIR_CONTROLLER' });
      expect(perm.allowed).toBe(false);

      const director = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.user;
      const permDirector = checkPermission(director, 'VIEW_GROUND_TRUTH', { assignedRole: 'WHITE_CELL_DIRECTOR' });
      expect(permDirector.allowed).toBe(true);
    });

    it('records all privileged actions into SQLite audit_logs table', () => {
      const logs = db.prepare("SELECT * FROM audit_logs WHERE action IN ('ROOM_CREATED', 'EXERCISE_STARTED')").all() as any[];
      expect(logs.length).toBeGreaterThanOrEqual(2);
      const actions = logs.map((l) => l.action);
      expect(actions).toContain('ROOM_CREATED');
      expect(actions).toContain('EXERCISE_STARTED');
    });
  });
});
