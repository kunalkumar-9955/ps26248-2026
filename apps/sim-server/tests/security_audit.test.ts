process.env['DATABASE_PATH'] = ':memory:';

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { initDatabase, db, closeDatabase } from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { authService } from '../src/auth/service.js';
import { roomManager } from '../src/room_manager.js';
import { loginRateLimiter } from '../src/auth/crypto.js';
import { logger } from '../src/logger.js';

describe('Phase 8: Security Audit, RBAC, Isolation & Ground-Truth Containment', () => {
  let app: any;
  let adminToken: string;
  let directorToken: string;
  let hqToken: string;
  let landToken: string;
  let outsiderAirToken: string;
  let observerToken: string;

  let directorUser: any;
  let hqUser: any;
  let landUser: any;
  let outsiderAirUser: any;

  let roomAId: string;
  let sessionAId: string;
  let sampleDecisionId: string;
  let baseWsUrl: string;

  beforeAll(async () => {
    loginRateLimiter.clearAll();
    logger.clearForTests();
    initDatabase();
    sessionManager.init();
    app = await createApp({ enableStatic: false });

    const addr = await app.listen({ port: 0, host: '127.0.0.1' });
    const parsedUrl = new URL(addr);
    baseWsUrl = `ws://127.0.0.1:${parsedUrl.port}/ws/session`;

    const adminAuth = authService.authenticateUser({ username: 'admin', password: 'dssc2026' })!;
    const dirAuth = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!;
    const hqAuth = authService.authenticateUser({ username: 'hq_cmd', password: 'dssc2026' })!;
    const landAuth = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!;
    const airAuth = authService.authenticateUser({ username: 'air_ctrl', password: 'dssc2026' })!;
    const obsAuth = authService.authenticateUser({ username: 'observer', password: 'dssc2026' })!;

    adminToken = adminAuth.token;
    directorToken = dirAuth.token;
    hqToken = hqAuth.token;
    landToken = landAuth.token;
    outsiderAirToken = airAuth.token;
    observerToken = obsAuth.token;

    directorUser = dirAuth.user;
    hqUser = hqAuth.user;
    landUser = landAuth.user;
    outsiderAirUser = airAuth.user;

    // Create Room A and add ONLY HQ, LAND, OBSERVER (AIR is an outsider!)
    const room = roomManager.createRoom(directorUser, 'SECURITY AUDIT ROOM ALPHA', '11111111-0001-0001-0001-000000000001', 6);
    roomAId = room.id;
    roomManager.joinRoomByCode(room.joinCode, hqUser);
    roomManager.joinRoomByCode(room.joinCode, landUser);
    roomManager.joinRoomByCode(room.joinCode, obsAuth.user);

    const started = roomManager.startRoomExercise(roomAId, directorUser);
    sessionAId = started.sessionId;

    // Step simulation briefly and pause cleanly
    sessionManager.pauseSession(sessionAId);
    const activeSession = sessionManager.getSession(sessionAId)!;
    for (let i = 0; i < 6; i++) {
      sessionManager.stepSession(sessionAId);
    }

    // Submit a decision by LAND_COMMANDER containing XSS + CSV formula injection payload
    const decRes = await app.inject({
      method: 'POST',
      url: `/api/decisions/${sessionAId}`,
      headers: {
        authorization: `Bearer ${landToken}`,
        'x-user-role': 'WHITE_CELL_DIRECTOR', // spoof attempt!
      },
      payload: {
        role: 'WHITE_CELL_DIRECTOR', // spoof attempt!
        decisionType: 'REDEPLOY',
        rationale: '=CMD("calc") <script>alert("xss")</script>',
        confidence: 0.8,
        assessedInfoQuality: 0.75,
      },
    });
    expect(decRes.statusCode).toBe(200);
    const decBody = JSON.parse(decRes.body);
    sampleDecisionId = decBody.decision.id;
    // Server must record verified room role LAND_COMMANDER, never client spoof
    expect(decBody.decision.role).toBe('LAND_COMMANDER');

    // Close session cleanly
    activeSession.status = 'COMPLETED';
    db.prepare("UPDATE sessions SET status = 'COMPLETED' WHERE id = ?").run(sessionAId);
  });

  afterAll(async () => {
    sessionManager.stopAllTimers();
    if (app) await app.close();
    closeDatabase();
  });

  it('1. Rejects unauthenticated, passwordless, wrong-password, query-token, revoked, and expired credentials', async () => {
    // Missing / wrong password on login API
    const noPwdRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'director' },
    });
    expect([400, 401]).toContain(noPwdRes.statusCode);

    const badPwdRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'director', password: 'incorrect-password' },
    });
    expect(badPwdRes.statusCode).toBe(401);

    // Unauthenticated API calls must return 401 across all private endpoints
    const protectedEndpoints: Array<{ method: string; url: string }> = [
      { method: 'GET', url: '/api/sessions' },
      { method: 'GET', url: `/api/sessions/${sessionAId}` },
      { method: 'GET', url: '/api/rooms' },
      { method: 'GET', url: '/api/scenarios' },
      { method: 'GET', url: `/api/decisions/${sessionAId}` },
      { method: 'GET', url: `/api/messages/${sessionAId}` },
      { method: 'GET', url: `/api/diagnoses/${sessionAId}` },
      { method: 'GET', url: `/api/probes/${sessionAId}` },
      { method: 'GET', url: `/api/replay/${sessionAId}/metadata` },
      { method: 'GET', url: `/api/aar/${sessionAId}` },
      { method: 'GET', url: '/api/admin/overview' },
    ];
    for (const ep of protectedEndpoints) {
      const res = await app.inject({ method: ep.method, url: ep.url });
      expect(res.statusCode).toBe(401);
    }

    // URL query token parameter must NOT be accepted on HTTP routes
    const queryTokenRes = await app.inject({
      method: 'GET',
      url: `/api/sessions?token=${encodeURIComponent(directorToken)}`,
    });
    expect(queryTokenRes.statusCode).toBe(401);

    // Logout / revocation invalidates token immediately
    const tempLogin = authService.authenticateUser({ username: 'cyber_ew', password: 'dssc2026' })!;
    const okBefore = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${tempLogin.token}` },
    });
    expect(okBefore.statusCode).toBe(200);

    await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { authorization: `Bearer ${tempLogin.token}` },
    });

    const deniedAfter = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${tempLogin.token}` },
    });
    expect(deniedAfter.statusCode).toBe(401);

    // Expired token rejected
    const expLogin = authService.authenticateUser({ username: 'maritime_cmd', password: 'dssc2026' })!;
    db.prepare("UPDATE auth_tokens SET expires_at = '2020-01-01T00:00:00.000Z' WHERE user_id = 'usr-maritime'").run();
    const expiredRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${expLogin.token}` },
    });
    expect(expiredRes.statusCode).toBe(401);
  });

  it('2. Protects tokens/passwords in database and sanitized logs (no raw secrets stored or logged)', () => {
    const dbTokens = db.prepare('SELECT token FROM auth_tokens').all() as Array<{ token: string }>;
    expect(dbTokens.some((t) => t.token === directorToken)).toBe(false);
    expect(dbTokens.some((t) => t.token === adminToken)).toBe(false);

    const recentLogs = JSON.stringify(logger.getRecentLogs(200));
    expect(recentLogs).not.toContain(directorToken);
    expect(recentLogs).not.toContain(adminToken);
    expect(recentLogs).not.toContain('dssc2026');
  });

  it('3. Enforces RBAC boundaries across trainees, observer, White Cell instructor, and ADMIN', async () => {
    // Trainee blocked from instructor simulation controls & scenario writes & annotations
    const simStartBlocked = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionAId}/start`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(simStartBlocked.statusCode).toBe(403);

    const injectBlocked = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionAId}/inject`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: { id: 'inj-hack', triggerTick: 1, type: 'EW_JAMMING', parameters: {} },
    });
    expect(injectBlocked.statusCode).toBe(403);

    const scnCreateBlocked = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { name: 'Hack' },
    });
    expect(scnCreateBlocked.statusCode).toBe(403);

    const annotBlocked = await app.inject({
      method: 'POST',
      url: `/api/aar/${sessionAId}/annotations`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: { targetType: 'SESSION', content: 'Tamper' },
    });
    expect(annotBlocked.statusCode).toBe(403);

    // Observer blocked from operational orders, comms, diagnoses, probes
    const obsDecBlocked = await app.inject({
      method: 'POST',
      url: `/api/decisions/${sessionAId}`,
      headers: { authorization: `Bearer ${observerToken}` },
      payload: { decisionType: 'ATTACK', rationale: 'Observer order attempt' },
    });
    expect(obsDecBlocked.statusCode).toBe(403);

    const obsMsgBlocked = await app.inject({
      method: 'POST',
      url: `/api/messages/${sessionAId}/send`,
      headers: { authorization: `Bearer ${observerToken}` },
      payload: { toRole: 'HQ_COMMANDER', content: 'Unauthorized TX' },
    });
    expect(obsMsgBlocked.statusCode).toBe(403);

    // Non-ADMIN (including White Cell Director / Instructor!) blocked from ADMIN OPS & Backups
    for (const nonAdminTok of [landToken, hqToken, observerToken, directorToken]) {
      const opsRes = await app.inject({
        method: 'GET',
        url: '/api/admin/overview',
        headers: { authorization: `Bearer ${nonAdminTok}` },
      });
      expect(opsRes.statusCode).toBe(403);

      const bakRes = await app.inject({
        method: 'POST',
        url: '/api/admin/backups',
        headers: { authorization: `Bearer ${nonAdminTok}` },
        payload: {},
      });
      expect(bakRes.statusCode).toBe(403);
    }

    // ADMIN allowed on Admin Overview
    const adminOpsRes = await app.inject({
      method: 'GET',
      url: '/api/admin/overview',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminOpsRes.statusCode).toBe(200);
    const adminBody = JSON.parse(adminOpsRes.body);
    expect(adminBody.deployment.airGapMode).toBe(true);
    expect(adminBody.deployment.aiEnabled).toBe(false);
  });

  it('4. Enforces strict cross-room isolation for non-members across Room, Session, Replay, and AAR', async () => {
    const outsiderEndpoints: Array<{ method: string; url: string; payload?: any }> = [
      { method: 'GET', url: `/api/rooms/${roomAId}` },
      { method: 'GET', url: `/api/sessions/${sessionAId}` },
      { method: 'GET', url: `/api/decisions/${sessionAId}` },
      { method: 'POST', url: `/api/decisions/${sessionAId}`, payload: { decisionType: 'REDEPLOY', rationale: 'Cross-room inject' } },
      { method: 'GET', url: `/api/messages/${sessionAId}` },
      { method: 'GET', url: `/api/probes/${sessionAId}` },
      { method: 'GET', url: `/api/replay/${sessionAId}/metadata` },
      { method: 'GET', url: `/api/replay/${sessionAId}/state?tick=1&role=AIR_CONTROLLER` },
      { method: 'GET', url: `/api/aar/${sessionAId}` },
      { method: 'GET', url: `/api/aar/${sessionAId}/csv` },
      { method: 'GET', url: `/api/aar/${sessionAId}/print` },
    ];

    expect(outsiderAirUser.defaultRole).toBe('AIR_CONTROLLER');
    for (const ep of outsiderEndpoints) {
      const res = await app.inject({
        method: ep.method,
        url: ep.url,
        headers: { authorization: `Bearer ${outsiderAirToken}` },
        ...(ep.payload ? { payload: ep.payload } : {}),
      });
      expect(res.statusCode).toBe(403);
    }
  });

  it('5. Blocks ground-truth leakage, cross-perspective replay, and individual AAR spoofing', async () => {
    // Replay Ground Truth & Cross-Perspective blocked for Land Commander
    const replayGtDenied = await app.inject({
      method: 'GET',
      url: `/api/replay/${sessionAId}/state?tick=2&role=WHITE_CELL_DIRECTOR`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(replayGtDenied.statusCode).toBe(403);

    const replayHqDenied = await app.inject({
      method: 'GET',
      url: `/api/replay/${sessionAId}/state?tick=2&role=HQ_COMMANDER`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(replayHqDenied.statusCode).toBe(403);

    const replayEventsDenied = await app.inject({
      method: 'GET',
      url: `/api/replay/${sessionAId}/events`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(replayEventsDenied.statusCode).toBe(403);

    // Valid own-role replay contains no groundTruth or injectAtTick
    const ownReplay = await app.inject({
      method: 'GET',
      url: `/api/replay/${sessionAId}/state?tick=2&role=LAND_COMMANDER`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(ownReplay.statusCode).toBe(200);
    const replayBody = JSON.parse(ownReplay.body);
    expect(replayBody.state.groundTruth).toBeUndefined();
    expect(replayBody.state.injectAtTick).toBeNull();

    // AAR individual perspective isolation
    const indDenied = await app.inject({
      method: 'GET',
      url: `/api/aar/${sessionAId}/individual/HQ_COMMANDER`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(indDenied.statusCode).toBe(403);

    // Decision reconstruction must redact ground truth for trainee even as room member
    const reconRes = await app.inject({
      method: 'GET',
      url: `/api/aar/${sessionAId}/decision/${sampleDecisionId}`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(reconRes.statusCode).toBe(200);
    const reconBody = JSON.parse(reconRes.body);
    expect(String(reconBody.reconstruction.groundTruthAtTick)).toContain('REDACTED');

    // Probes endpoint never exposes groundTruthAnswer or allScheduledProbes to trainee
    const probesRes = await app.inject({
      method: 'GET',
      url: `/api/probes/${sessionAId}`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(probesRes.statusCode).toBe(200);
    const probesBody = JSON.parse(probesRes.body);
    expect(probesBody.allScheduledProbes).toBeUndefined();
  });

  it('6. Neutralizes XSS and CSV formula injection and rejects path traversal safely', async () => {
    const printRes = await app.inject({
      method: 'GET',
      url: `/api/aar/${sessionAId}/print`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(printRes.statusCode).toBe(200);
    expect(printRes.body).not.toContain('<script>alert("xss")</script>');
    expect(printRes.body).toContain('&lt;script&gt;');

    const csvRes = await app.inject({
      method: 'GET',
      url: `/api/aar/${sessionAId}/csv`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(csvRes.statusCode).toBe(200);
    expect(csvRes.body).not.toContain('"=CMD');
    expect(csvRes.body).toContain("'=CMD");

    // Path traversal blocked on Admin Backup endpoints
    const traversalRes = await app.inject({
      method: 'POST',
      url: '/api/admin/backups/..%2F..%2Fetc%2Fpasswd/verify',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(traversalRes.statusCode).toBe(400);
  });

  it('7. Enforces WebSocket authentication, cross-room isolation, RBAC, and mid-session revocation', async () => {
    // A. Sending command without authenticating fails
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(baseWsUrl);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'SIM_START' }));
      });
      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        try {
          expect(msg.type).toBe('ERROR');
          expect(msg.code).toBe('UNAUTHORIZED');
          ws.close();
          resolve();
        } catch (err) {
          reject(err);
        }
      });
      ws.on('error', reject);
    });

    // B. Cross-room join via WS closes with 4003
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${baseWsUrl}?roomId=${roomAId}&sessionId=${sessionAId}`);
      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'AUTH', token: outsiderAirToken, roomId: roomAId, sessionId: sessionAId }));
      });
      ws.on('close', (code) => {
        try {
          expect(code).toBe(4003);
          resolve();
        } catch (err) {
          reject(err);
        }
      });
      ws.on('error', reject);
    });

    // C. Authenticated trainee cannot run SIM_START; revoked token closes socket cleanly with 4001
    const tempLand = authService.authenticateUser({ username: 'land_cmd', password: 'dssc2026' })!;
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(baseWsUrl);
      let step = 0;

      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'AUTH', token: tempLand.token, roomId: roomAId, sessionId: sessionAId }));
      });

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        try {
          if (msg.type === 'AUTH_SUCCESS' && step === 0) {
            step = 1;
            ws.send(JSON.stringify({ type: 'SIM_START' }));
          } else if (msg.type === 'ERROR' && step === 1) {
            expect(msg.code).toBe('FORBIDDEN');
            step = 2;
            authService.revokeToken(tempLand.token);
            ws.send(JSON.stringify({ type: 'PING' }));
          }
        } catch (err) {
          reject(err);
        }
      });

      ws.on('close', (code) => {
        try {
          expect(step).toBe(2);
          expect(code).toBe(4001);
          resolve();
        } catch (err) {
          reject(err);
        }
      });
      ws.on('error', reject);
    });
  });
});
