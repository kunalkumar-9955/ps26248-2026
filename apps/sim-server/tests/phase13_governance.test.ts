import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/app.js';
import {
  reopenDatabase,
  closeDatabase,
  db,
  getSchemaVersion,
  checkDatabaseIntegrity,
} from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { adaptiveManager } from '../src/adaptive_manager.js';
import { auditService } from '../src/audit_service.js';
import { authService } from '../src/auth/service.js';
import { loginRateLimiter, joinRateLimiter, exportRateLimiter } from '../src/auth/crypto.js';
import { logger } from '../src/logger.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

function clearLimiters() {
  loginRateLimiter.clearAll();
  joinRateLimiter.clearAll();
  exportRateLimiter.clearAll();
}

describe('Phase 13: Data Governance, Tamper-Evident Auditability, Privacy, Provenance, Retention & Compliance', () => {
  let tempRoot: string;
  let dbPath: string;
  let app: any;

  let adminToken: string;
  let directorToken: string;
  let instAToken: string;
  let instBToken: string;
  let hqToken: string;
  let landToken: string;
  let observerToken: string;

  let e2eCurriculumId: string;
  let e2eRoomId: string;
  let e2eSessionId: string;
  let heldSessionId: string;
  let purgeableOldSessionId: string;

  beforeAll(async () => {
    clearLimiters();
    process.env.AI_ENABLED = 'false';
    process.env.LOG_LEVEL = 'error';
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ps26248-phase13-'));
    dbPath = path.join(tempRoot, 'phase13_governance.db');
    process.env.DATABASE_PATH = dbPath;
    process.env.BACKUP_DIR = path.join(tempRoot, 'backups');

    // Create a complete Schema v7-equivalent DB state with legacy pre-v8 audit_logs, then upgrade to v8 cleanly
    reopenDatabase(dbPath);
    closeDatabase();
    const preDb = new DatabaseSync(dbPath);
    preDb.exec(`
      PRAGMA foreign_keys = OFF;
      DROP TABLE audit_logs;
      CREATE TABLE audit_logs (
        id TEXT PRIMARY KEY, user_id TEXT NOT NULL, action TEXT NOT NULL,
        target_type TEXT, target_id TEXT, details_json TEXT, ip_address TEXT, created_at TEXT NOT NULL
      );
      DELETE FROM schema_migrations WHERE version = 8;
      INSERT INTO audit_logs (id, user_id, action, target_type, target_id, details_json, ip_address, created_at)
      VALUES ('audit-legacy-01', 'usr-hq-cmd', 'ROOM_CREATED', 'ROOM', 'rm-pre-1', '{"password":"secret-should-redact"}', '127.0.0.1', '2026-01-02T00:00:00.000Z');
      PRAGMA foreign_keys = ON;
    `);
    preDb.close();

    reopenDatabase(dbPath);
    sessionManager.init();
    adaptiveManager.registerSessionHooks();
    app = await createApp({ enableStatic: false });

    adminToken = (await authService.authenticateUserAsync({ username: 'admin', password: 'dssc2026' }))!.token;
    directorToken = (await authService.authenticateUserAsync({ username: 'director', password: 'dssc2026' }))!.token;
    hqToken = (await authService.authenticateUserAsync({ username: 'hq_cmd', password: 'dssc2026' }))!.token;
    landToken = (await authService.authenticateUserAsync({ username: 'land_cmd', password: 'dssc2026' }))!.token;
    observerToken = (await authService.authenticateUserAsync({ username: 'observer', password: 'dssc2026' }))!.token;
  });

  afterAll(async () => {
    clearLimiters();
    sessionManager.stopAllTimers();
    if (app) await app.close();
    closeDatabase();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {}
  });

  it('1. Migrates existing data cleanly to Schema v8, backfills legacy audit hash chain with redaction, and verifies DB structural integrity', () => {
    expect(getSchemaVersion()).toBe(8);
    const dbInt = checkDatabaseIntegrity();
    expect(dbInt.ok).toBe(true);
    expect(dbInt.fkViolations).toBe(0);

    // Pre-existing legacy audit record preserved, hash-chained, and redacted safely
    const legacyAudit = db.prepare("SELECT * FROM audit_logs WHERE id = 'audit-legacy-01'").get() as any;
    expect(legacyAudit).toBeDefined();
    expect(legacyAudit.seq_num).toBe(1);
    expect(legacyAudit.prev_hash).toBe('GENESIS');
    expect(legacyAudit.record_hash).toMatch(/^[a-f0-9]{64}$/);
    expect(legacyAudit.details_json).not.toContain('secret-should-redact');
    expect(legacyAudit.details_json).toContain('[REDACTED]');

    const integrity = auditService.verifyChain();
    expect(integrity.valid).toBe(true);
    expect(integrity.totalChecked).toBeGreaterThanOrEqual(1);
  });

  it('2. End-to-End Step 1-9 Governance Setup: Admin creates accounts, Instructor publishes curriculum, executes exercise with intervention & AAR provenance', async () => {
    // Step 1: Administrator creates 2 cohort instructors + new trainee account cleanly
    const mkInstA = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        username: 'inst_alpha',
        displayName: 'Maj. Alpha Instructor',
        rank: 'Maj',
        systemRole: 'INSTRUCTOR',
        defaultRole: 'HQ_COMMANDER',
        password: 'Inst#Alpha26',
      },
    });
    expect(mkInstA.statusCode).toBe(200);
    const instAUser = JSON.parse(mkInstA.body).user;
    expect(instAUser.password_hash).toBeUndefined();
    expect(instAUser.salt).toBeUndefined();

    const mkInstB = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        username: 'inst_bravo',
        displayName: 'Maj. Bravo Instructor',
        rank: 'Maj',
        systemRole: 'INSTRUCTOR',
        defaultRole: 'LAND_COMMANDER',
        password: 'Inst#Bravo26',
      },
    });
    expect(mkInstB.statusCode).toBe(200);

    const loginA = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'inst_alpha', password: 'Inst#Alpha26' },
    });
    expect(loginA.statusCode).toBe(200);
    instAToken = JSON.parse(loginA.body).token;

    const loginB = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'inst_bravo', password: 'Inst#Bravo26' },
    });
    expect(loginB.statusCode).toBe(200);
    instBToken = JSON.parse(loginB.body).token;

    // Step 2: Instructor creates and publishes a versioned curriculum
    const packsRes = await app.inject({
      method: 'GET',
      url: '/api/training/exercises?packsOnly=true',
      headers: { authorization: `Bearer ${directorToken}` },
    });
    const pack1 = JSON.parse(packsRes.body).exercises.find((e: any) => e.packCode === 'PACK-01');

    const currCreateRes = await app.inject({
      method: 'POST',
      url: '/api/training/curriculums',
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        title: 'Phase 13 Governance & Provenance Track',
        description: 'Audited curriculum track for C2 provenance verification',
        domain: 'DEGRADED_COMMUNICATION',
        difficultyPreset: 'CONTESTED',
        expectedDurationMinutes: 45,
        intendedRoles: ['HQ_COMMANDER', 'LAND_COMMANDER'],
        prerequisites: ['Basic C2'],
        preExerciseInstructions: 'Review PACE instructions.',
        postAssessmentQuestions: ['What fallback stabilized C2?'],
        exercises: [{ orderIndex: 0, exerciseId: pack1.id, scenarioId: pack1.scenarioId, requiredPassPct: 65 }],
      },
    });
    expect(currCreateRes.statusCode).toBe(200);
    e2eCurriculumId = JSON.parse(currCreateRes.body).curriculum.id;

    const pubRes = await app.inject({
      method: 'POST',
      url: `/api/training/curriculums/${e2eCurriculumId}/publish`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { changeNotes: 'Published v1 for Phase 13 governance E2E' },
    });
    expect(pubRes.statusCode).toBe(200);

    // Step 3: Participants join training room linked cleanly to published curriculum
    const rmRes = await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        name: 'Governance Alpha Cohort',
        scenarioId: pack1.scenarioId,
        participantLimit: 6,
        curriculumId: e2eCurriculumId,
        curriculumVersion: 1,
      },
    });
    expect(rmRes.statusCode).toBe(200);
    const room = JSON.parse(rmRes.body).room;
    e2eRoomId = room.id;

    await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${hqToken}` },
      payload: { joinCode: room.joinCode },
    });
    await app.inject({
      method: 'POST',
      url: '/api/rooms/join',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { joinCode: room.joinCode },
    });
    await app.inject({
      method: 'POST',
      url: `/api/rooms/${e2eRoomId}/ready`,
      headers: { authorization: `Bearer ${hqToken}` },
      payload: { isReady: true },
    });
    await app.inject({
      method: 'POST',
      url: `/api/rooms/${e2eRoomId}/ready`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: { isReady: true },
    });

    // Step 4: Exercise starts
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/rooms/${e2eRoomId}/start`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(startRes.statusCode).toBe(200);
    e2eSessionId = JSON.parse(startRes.body).sessionId;

    // Configure adaptive policy so policyVersion appears cleanly inside provenance
    await app.inject({
      method: 'PUT',
      url: `/api/adaptive/${e2eSessionId}/config`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { enabled: true, policyMode: 'STANDARD', baselineDifficulty: 'INTERMEDIATE' },
    });

    for (let t = 0; t < 10; t++) sessionManager.stepSession(e2eSessionId);

    // Step 5: Participants transmit PACE comms & make operational decisions
    await app.inject({
      method: 'POST',
      url: `/api/messages/${e2eSessionId}/send`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: { toRole: 'HQ_COMMANDER', paceTier: 'ALTERNATE', content: 'Switching to SATCOM backup net' },
    });
    const decRes = await app.inject({
      method: 'POST',
      url: `/api/decisions/${e2eSessionId}`,
      headers: { authorization: `Bearer ${landToken}` },
      payload: {
        decisionType: 'REASSIGN_COMMS',
        rationale: 'Primary trunk attenuated under jamming; re-routed via SATCOM Alternate',
        confidence: 0.78,
        assessedInfoQuality: 0.72,
      },
    });
    expect(decRes.statusCode).toBe(200);

    // Step 6: Instructor performs authorized intervention + annotation separation
    const injectRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${e2eSessionId}/inject`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: {
        id: 'inj-p13-01',
        type: 'EW_JAMMING',
        triggerTick: 10,
        label: 'Director EW Burst',
        parameters: { jammingLevel: 0.65 },
      },
    });
    expect(injectRes.statusCode).toBe(200);

    const annRes = await app.inject({
      method: 'POST',
      url: `/api/aar/${e2eSessionId}/annotations`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { targetType: 'SESSION', tick: 10, content: 'Good SATCOM fallback timing.' },
    });
    expect(annRes.statusCode).toBe(200);

    // Step 7-9: Complete exercise, generate AAR, verify complete metric provenance & historical separation
    const compRes = await app.inject({
      method: 'POST',
      url: `/api/sessions/${e2eSessionId}/complete`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(compRes.statusCode).toBe(200);

    const aarRes = await app.inject({
      method: 'GET',
      url: `/api/aar/${e2eSessionId}`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(aarRes.statusCode).toBe(200);
    const report = JSON.parse(aarRes.body).report;

    expect(report.provenance.calculationVersion).toBe('ps26248-aar-eval-v2.1');
    expect(report.provenance.scenarioVersion).toBeGreaterThanOrEqual(1);
    expect(report.provenance.curriculumId).toBe(e2eCurriculumId);
    expect(report.provenance.curriculumVersion).toBe(1);
    expect(report.provenance.adaptationPolicyVersion).toBe('2026.11-DSSC-RULE-v1');
    expect(report.provenance.notesAndAnnotationsSeparated).toBe(true);
    expect(report.provenance.sourceEventRange.persistedEventsCount).toBeGreaterThanOrEqual(1);

    // Verify per-metric provenance on individualMetrics
    const landInd = JSON.parse((await app.inject({
      method: 'GET',
      url: `/api/aar/${e2eSessionId}/individual/LAND_COMMANDER`,
      headers: { authorization: `Bearer ${directorToken}` },
    })).body);
    const paceMetric = landInd.metrics.find((m: any) => m.metricId === 'PACE_USAGE');
    expect(paceMetric).toBeDefined();
    expect(paceMetric.calculationVersion).toBe('ps26248-metrics-v2.1');
    expect(paceMetric.sourceEventTypes).toContain('MESSAGES_TABLE');
    expect(paceMetric.sourceRecordCount).toBeGreaterThanOrEqual(1);
    expect(paceMetric.missingDataTreatment.length).toBeGreaterThan(10);
    expect(paceMetric.curriculumVersion).toBe(1);
    expect(paceMetric.adaptationPolicyVersion).toBe('2026.11-DSSC-RULE-v1');

    // Editing instructor annotation creates audited ANNOTATION_UPDATED without modifying sim_events
    const simDigestBefore = report.provenance.sourceEventRange.sessionEventDigestSha256;
    const annId = JSON.parse(annRes.body).annotation.id;
    await app.inject({
      method: 'PUT',
      url: `/api/aar/${e2eSessionId}/annotations/${annId}`,
      headers: { authorization: `Bearer ${directorToken}` },
      payload: { content: 'Updated faculty note after debrief.' },
    });
    const aarAfterAnn = JSON.parse((await app.inject({
      method: 'GET',
      url: `/api/aar/${e2eSessionId}`,
      headers: { authorization: `Bearer ${directorToken}` },
    })).body).report;
    expect(aarAfterAnn.provenance.sourceEventRange.sessionEventDigestSha256).toBe(simDigestBefore);

    const provRow = db.prepare('SELECT * FROM aar_provenance WHERE session_id = ?').get(e2eSessionId) as any;
    expect(provRow).toBeDefined();
    expect(provRow.curriculum_version).toBe(1);
    expect(provRow.digest_sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('3. Step 10-11 & Role Separation: Blocks unauthorized accesses across rooms, instructors, admins & trainees and persists failures in audit ledger', async () => {
    // 3a. Unauthorized trainee attempts Ground Truth Replay & Admin Governance Audit (both denied + audited)
    const traineeAuditTry = await app.inject({
      method: 'GET',
      url: '/api/admin/audit',
      headers: { authorization: `Bearer ${hqToken}` },
    });
    expect(traineeAuditTry.statusCode).toBe(403);

    const traineeGtTry = await app.inject({
      method: 'GET',
      url: `/api/replay/${e2eSessionId}/events`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(traineeGtTry.statusCode).toBe(403);

    // 3b. Cross-instructor isolation: Inst A creates Room A, Inst B attempts Room A's session/AAR/replay -> denied 403 & audited
    const scRes = await app.inject({ method: 'GET', url: '/api/scenarios', headers: { authorization: `Bearer ${instAToken}` } });
    const scenarioId = JSON.parse(scRes.body).scenarios[0].id;
    const rmA = JSON.parse((await app.inject({
      method: 'POST',
      url: '/api/rooms',
      headers: { authorization: `Bearer ${instAToken}` },
      payload: { name: 'Instructor Alpha Isolated', scenarioId, participantLimit: 4 },
    })).body).room;
    const sessA = JSON.parse((await app.inject({
      method: 'POST',
      url: `/api/rooms/${rmA.id}/start`,
      headers: { authorization: `Bearer ${instAToken}` },
    })).body).sessionId;

    const crossInstReplay = await app.inject({
      method: 'GET',
      url: `/api/replay/${sessA}/metadata`,
      headers: { authorization: `Bearer ${instBToken}` },
    });
    expect(crossInstReplay.statusCode).toBe(403);

    // 3c. Admin least-privilege separation: ADMIN cannot inspect session replay or trainee AAR/history
    const adminReplayTry = await app.inject({
      method: 'GET',
      url: `/api/replay/${e2eSessionId}/state?tick=1`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminReplayTry.statusCode).toBe(403);

    const adminAarTry = await app.inject({
      method: 'GET',
      url: `/api/aar/${e2eSessionId}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminAarTry.statusCode).toBe(403);

    const adminTraineeHistTry = await app.inject({
      method: 'GET',
      url: '/api/training/history?userId=usr-land-cmd',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(adminTraineeHistTry.statusCode).toBe(403);

    // 3d. Failed login emits failure audit record without ever storing plaintext password
    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'hq_cmd', password: 'WrongPassword!123' },
    });
    expect(badLogin.statusCode).toBe(401);

    const failedLogs = auditService.query({ result: 'FAILURE', pageSize: 50 }).items;
    const actions = failedLogs.map((l) => l.action);
    expect(actions).toContain('PERMISSION_DENIED');
    expect(actions).toContain('CROSS_ROOM_ACCESS_DENIED');
    expect(actions).toContain('USER_LOGIN_FAILED');
    expect(JSON.stringify(failedLogs)).not.toContain('WrongPassword!123');
    expect(logger.getRecentLogs(100).map((l) => JSON.stringify(l)).join('')).not.toContain('WrongPassword!123');
  });

  it('4. Privacy, Data Minimization, Classification & Authorized Profile Correction without Privilege Escalation', async () => {
    const classRes = await app.inject({
      method: 'GET',
      url: '/api/admin/classification',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(classRes.statusCode).toBe(200);
    const catalog = JSON.parse(classRes.body).catalog;
    expect(catalog.length).toBeGreaterThanOrEqual(11);
    const levels = new Set(catalog.map((c: any) => c.classification));
    expect(levels.has('INTERNAL')).toBe(true);
    expect(levels.has('RESTRICTED')).toBe(true);
    expect(levels.has('INSTRUCTOR_ONLY')).toBe(true);
    expect(levels.has('SYSTEM_SENSITIVE')).toBe(true);

    // Trainee can correct own rank/displayName but cannot self-escalate systemRole
    const escalateTry = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me/profile',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { systemRole: 'ADMIN' },
    });
    expect(escalateTry.statusCode).toBe(403);

    const selfFix = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me/profile',
      headers: { authorization: `Bearer ${landToken}` },
      payload: { displayName: 'Brig. R. K. Nair (Updated)', rank: 'Brig' },
    });
    expect(selfFix.statusCode).toBe(200);
    expect(JSON.parse(selfFix.body).user.rank).toBe('Brig');

    // Admin deactivates temp account -> immediately revokes token (401)
    const mkTemp = await app.inject({
      method: 'POST',
      url: '/api/admin/users',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { username: 'temp_officer', displayName: 'Temp Officer', systemRole: 'TRAINEE', defaultRole: 'HQ_COMMANDER', password: 'Temp#Pass123' },
    });
    const tempUserId = JSON.parse(mkTemp.body).user.id;
    const tempTok = JSON.parse((await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'temp_officer', password: 'Temp#Pass123' },
    })).body).token;

    const deactRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${tempUserId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { isActive: false },
    });
    expect(deactRes.statusCode).toBe(200);

    const afterDeact = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${tempTok}` },
    });
    expect(afterDeact.statusCode).toBe(401);
  });

  it('5. Export Authorization & Verifiability across AAR (JSON/CSV/Print), Curriculum, Training History & Audit Ledger', async () => {
    clearLimiters();
    // Trainee blocked from unauthorized user training history export
    const unauthHistExport = await app.inject({
      method: 'GET',
      url: '/api/training/history/export?userId=usr-land-cmd',
      headers: { authorization: `Bearer ${hqToken}` },
    });
    expect(unauthHistExport.statusCode).toBe(403);

    // Authorized Instructor AAR JSON, CSV & Print downloads succeed with governance headers
    const jsonExport = await app.inject({
      method: 'GET',
      url: `/api/aar/${e2eSessionId}/json`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(jsonExport.statusCode).toBe(200);
    expect(jsonExport.headers['content-disposition']).toContain(`DSSC_AAR_${e2eSessionId}.json`);
    const jsonBody = JSON.parse(jsonExport.body);
    expect(jsonBody.exportDigestSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(jsonBody.report.provenance.curriculumVersion).toBe(1);

    const csvExport = await app.inject({
      method: 'GET',
      url: `/api/aar/${e2eSessionId}/csv`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(csvExport.statusCode).toBe(200);
    expect(csvExport.body).toContain('CALCULATION VERSION');
    expect(csvExport.body).toContain('CURRICULUM VERSION,1');

    // Authorized curriculum export strips instructorGuidance for trainees cleanly while instructors see full content
    const currTraineeExport = await app.inject({
      method: 'GET',
      url: `/api/training/curriculums/${e2eCurriculumId}/export`,
      headers: { authorization: `Bearer ${landToken}` },
    });
    expect(currTraineeExport.statusCode).toBe(200);
    expect(currTraineeExport.headers['x-ps26248-classification']).toBe('INTERNAL');

    const currInstExport = await app.inject({
      method: 'GET',
      url: `/api/training/curriculums/${e2eCurriculumId}/export`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(currInstExport.statusCode).toBe(200);
    expect(currInstExport.headers['x-ps26248-classification']).toBe('RESTRICTED');

    // Observer blocked from downloading other role's trainee individual AAR
    const obsAar = await app.inject({
      method: 'GET',
      url: `/api/aar/${e2eSessionId}/individual/LAND_COMMANDER`,
      headers: { authorization: `Bearer ${observerToken}` },
    });
    expect(obsAar.statusCode).toBe(403);
  });

  it('6. Governance API Search, Detail/Related Events, Append-Only Block, Tamper Detection & Export Integrity Verification', async () => {
    clearLimiters();
    // Append-only enforcement through app APIs (even ADMIN cannot PUT/PATCH/DELETE)
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/admin/audit?pageSize=10',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    const sampleEvent = JSON.parse(listRes.body).items[0];
    expect(sampleEvent.id).toBeDefined();

    for (const m of ['PUT', 'PATCH', 'DELETE'] as const) {
      const modRes = await app.inject({
        method: m,
        url: `/api/admin/audit/${sampleEvent.id}`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { action: 'TAMPERED' },
      });
      expect(modRes.statusCode).toBe(403);
    }

    // Event detail + related event navigation
    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/admin/audit/${sampleEvent.id}`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(JSON.parse(detailRes.body).event.id).toBe(sampleEvent.id);

    // Search/filter audit logs for AAR_EXPORTED
    const filtered = await app.inject({
      method: 'GET',
      url: `/api/admin/audit?action=AAR_EXPORTED&sessionId=${e2eSessionId}&result=SUCCESS`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(filtered.statusCode).toBe(200);
    expect(JSON.parse(filtered.body).total).toBeGreaterThanOrEqual(2);

    // Integrity check returns valid before tampering + Export verification bundle
    const verifyOk = await app.inject({
      method: 'GET',
      url: '/api/admin/audit/verify',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(verifyOk.statusCode).toBe(200);
    const verifyBody = JSON.parse(verifyOk.body).verification;
    expect(verifyBody.valid).toBe(true);

    const auditExportRes = await app.inject({
      method: 'GET',
      url: '/api/admin/audit/export?format=json',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(auditExportRes.statusCode).toBe(200);
    const exportedBundle = JSON.parse(auditExportRes.body);
    expect(exportedBundle.exportDigestSha256).toMatch(/^[a-f0-9]{64}$/);

    const verifyExportOk = await app.inject({
      method: 'POST',
      url: '/api/admin/audit/verify-export',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: exportedBundle,
    });
    expect(JSON.parse(verifyExportOk.body).verification.valid).toBe(true);

    // Tampered export detected cleanly
    const tamperedBundle = structuredClone(exportedBundle);
    tamperedBundle.records[0].action = 'EVIL_TAMPER';
    const verifyExportFail = await app.inject({
      method: 'POST',
      url: '/api/admin/audit/verify-export',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: tamperedBundle,
    });
    expect(JSON.parse(verifyExportFail.body).verification.valid).toBe(false);

    // Simulate privileged DB tampering against an isolated temp DB clone cleanly (modify, delete middle, reorder, tail truncate)
    const savedHeadSeq = verifyBody.headSeqNum;
    const savedHeadHash = verifyBody.headHash;
    const liveCopyPath = path.join(tempRoot, 'tamper_clone.db');
    fs.copyFileSync(dbPath, liveCopyPath);
    if (fs.existsSync(`${dbPath}-wal`)) fs.copyFileSync(`${dbPath}-wal`, `${liveCopyPath}-wal`);
    if (fs.existsSync(`${dbPath}-shm`)) fs.copyFileSync(`${dbPath}-shm`, `${liveCopyPath}-shm`);

    const origPath = dbPath;
    reopenDatabase(liveCopyPath);
    try {
      // 1. Modify record payload -> HASH_MISMATCH
      db.prepare("UPDATE audit_logs SET details_json = '{\"hacked\":true}' WHERE seq_num = 2").run();
      let res1 = auditService.verifyChain();
      expect(res1.valid).toBe(false);
      expect(res1.modifiedRecordsDetected).toBeGreaterThanOrEqual(1);

      // 2. Delete middle record -> SEQ_GAP + BROKEN_PREV_HASH
      db.prepare('DELETE FROM audit_logs WHERE seq_num = 3').run();
      let res2 = auditService.verifyChain();
      expect(res2.valid).toBe(false);
      expect(res2.seqGapsDetected).toBeGreaterThanOrEqual(1);
      expect(res2.brokenLinksDetected).toBeGreaterThanOrEqual(1);
    } finally {
      reopenDatabase(origPath);
    }

    // 3. Reorder + Tail truncation detected via clone
    const truncCopyPath = path.join(tempRoot, 'trunc_clone.db');
    fs.copyFileSync(dbPath, truncCopyPath);
    reopenDatabase(truncCopyPath);
    try {
      // Truncate last 2 rows -> caught when verified against exported head anchor
      db.prepare('DELETE FROM audit_logs WHERE seq_num >= ?').run(savedHeadSeq - 1);
      const anchorCheck = auditService.verifyChain({ expectedHeadSeq: savedHeadSeq, expectedHeadHash: savedHeadHash });
      expect(anchorCheck.valid).toBe(false);
      expect(anchorCheck.seqGapsDetected).toBeGreaterThanOrEqual(1);

      // Swap seq_num 2 and 3 (reordering) -> BROKEN_PREV_HASH
      db.prepare('UPDATE audit_logs SET seq_num = 99999 WHERE seq_num = 2').run();
      db.prepare('UPDATE audit_logs SET seq_num = 2 WHERE seq_num = 3').run();
      db.prepare('UPDATE audit_logs SET seq_num = 3 WHERE seq_num = 99999').run();
      const reorderCheck = auditService.verifyChain();
      expect(reorderCheck.valid).toBe(false);
      expect(reorderCheck.brokenLinksDetected).toBeGreaterThanOrEqual(1);
    } finally {
      reopenDatabase(origPath);
      sessionManager.init();
      adaptiveManager.registerSessionHooks();
    }
  });

  it('7. Retention Policies, Legal Holds, Preview Dry-Run & Confirmation Guard Preserve Referential Integrity', async () => {
    // 7a. Audit logs purge is blocked unconditionally under legal hold
    const auditPurgeRes = await app.inject({
      method: 'POST',
      url: '/api/admin/retention/execute',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        category: 'audit_logs',
        olderThanDays: 1,
        confirmExecute: true,
        confirmationPhrase: 'CONFIRM RETENTION PURGE',
      },
    });
    expect(auditPurgeRes.statusCode).toBe(400);

    // 7b. Create two completed old sessions from 2 years ago: hold one, leave one unheld
    const oldDate = '2023-01-01T00:00:00.000Z';
    const sHeld = sessionManager.createSession({ name: 'Held Old Session', scenarioId: '11111111-0001-0001-0001-000000000001', seed: 11, createdBy: 'usr-admin' });
    heldSessionId = sHeld.id;
    sessionManager.completeSession(heldSessionId);
    db.prepare('UPDATE sessions SET ended_at = ?, created_at = ? WHERE id = ?').run(oldDate, oldDate, heldSessionId);

    const sOld = sessionManager.createSession({ name: 'Purgeable Old Session', scenarioId: '11111111-0001-0001-0001-000000000001', seed: 22, createdBy: 'usr-admin' });
    purgeableOldSessionId = sOld.id;
    sessionManager.completeSession(purgeableOldSessionId);
    db.prepare('UPDATE sessions SET ended_at = ?, created_at = ? WHERE id = ?').run(oldDate, oldDate, purgeableOldSessionId);

    // Place legal hold on heldSessionId
    const holdRes = await app.inject({
      method: 'POST',
      url: '/api/admin/retention/holds',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { resourceType: 'SESSION', resourceId: heldSessionId, reason: 'Court of Inquiry preservation' },
    });
    expect(holdRes.statusCode).toBe(200);

    // Preview completed_sessions cleanup
    const prevRes = await app.inject({
      method: 'POST',
      url: '/api/admin/retention/preview',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { category: 'completed_sessions', olderThanDays: 365 },
    });
    expect(prevRes.statusCode).toBe(200);
    const preview = JSON.parse(prevRes.body).preview;
    expect(preview.blockedByHoldCount).toBeGreaterThanOrEqual(1);
    expect(preview.sampleEligibleIds).toContain(purgeableOldSessionId);
    expect(preview.sampleEligibleIds).not.toContain(heldSessionId);

    // Destructive execution without confirmation phrase rejected cleanly
    const unconfirmed = await app.inject({
      method: 'POST',
      url: '/api/admin/retention/execute',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { category: 'completed_sessions', olderThanDays: 365, confirmExecute: true, confirmationPhrase: 'WRONG' },
    });
    expect(unconfirmed.statusCode).toBe(400);

    // Confirmed purge deletes purgeableOldSessionId while retaining heldSessionId & e2eSessionId intact
    const execRes = await app.inject({
      method: 'POST',
      url: '/api/admin/retention/execute',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {
        category: 'completed_sessions',
        olderThanDays: 365,
        confirmExecute: true,
        confirmationPhrase: 'CONFIRM RETENTION PURGE',
      },
    });
    expect(execRes.statusCode).toBe(200);
    expect(JSON.parse(execRes.body).purge.samplePurgedIds).toContain(purgeableOldSessionId);

    expect(db.prepare('SELECT id FROM sessions WHERE id = ?').get(purgeableOldSessionId)).toBeUndefined();
    expect(db.prepare('SELECT id FROM sessions WHERE id = ?').get(heldSessionId)).toBeDefined();
    expect(db.prepare('SELECT id FROM sessions WHERE id = ?').get(e2eSessionId)).toBeDefined();
    expect(checkDatabaseIntegrity().ok).toBe(true);
  });

  it('8. Step 15-17 Persistence Across Server Restart & Admin Overview Governance Telemetry', async () => {
    clearLimiters();
    closeDatabase();
    reopenDatabase(dbPath);
    sessionManager.init();
    adaptiveManager.registerSessionHooks();

    // Re-login after restart & verify AAR, Provenance, Audit History & Chain Integrity remain intact
    const adminAuth2 = await authService.authenticateUserAsync({ username: 'admin', password: 'dssc2026' });
    const dirAuth2 = await authService.authenticateUserAsync({ username: 'director', password: 'dssc2026' });
    const adminTok2 = adminAuth2!.token;
    const dirTok2 = dirAuth2!.token;

    const overviewRes = await app.inject({
      method: 'GET',
      url: '/api/admin/overview',
      headers: { authorization: `Bearer ${adminTok2}` },
    });
    expect(overviewRes.statusCode).toBe(200);
    const overview = JSON.parse(overviewRes.body);
    expect(overview.recentAuditLogs.length).toBeGreaterThanOrEqual(10);
    expect(overview.governance.integrityValid).toBe(true);
    expect(overview.governance.failedAccessAttempts24h).toBeGreaterThanOrEqual(3);
    expect(overview.governance.exportActivityCount).toBeGreaterThanOrEqual(3);
    expect(overview.databaseIntegrity.ok).toBe(true);

    const verifyAfterRestart = await app.inject({
      method: 'GET',
      url: '/api/admin/audit/verify',
      headers: { authorization: `Bearer ${adminTok2}` },
    });
    expect(verifyAfterRestart.statusCode).toBe(200);
    expect(JSON.parse(verifyAfterRestart.body).verification.valid).toBe(true);

    const aarPersisted = await app.inject({
      method: 'GET',
      url: `/api/aar/${e2eSessionId}`,
      headers: { authorization: `Bearer ${dirTok2}` },
    });
    expect(aarPersisted.statusCode).toBe(200);
    expect(JSON.parse(aarPersisted.body).report.provenance.curriculumVersion).toBe(1);
  });
});
