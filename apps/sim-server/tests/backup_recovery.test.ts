import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createApp } from '../src/app.js';
import {
  reopenDatabase,
  closeDatabase,
  db,
  getSchemaVersion,
  getSqliteModule,
  LATEST_SCHEMA_VERSION,
} from '../src/db.js';
import { sessionManager } from '../src/session_manager.js';
import { authService } from '../src/auth/service.js';
import { backupManager } from '../src/backup_manager.js';
import { loginRateLimiter } from '../src/auth/crypto.js';

describe('Phase 8: SQLite Backup, Integrity Verification & Safe Recovery', () => {
  let tempRoot: string;
  let liveDbPath: string;
  let backupDir: string;
  let app: any;
  let adminToken: string;
  let directorToken: string;

  beforeAll(async () => {
    loginRateLimiter.clearAll();
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ps26248-backup-suite-'));
    liveDbPath = path.join(tempRoot, 'live_trainer.db');
    backupDir = path.join(tempRoot, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });

    backupManager.setBackupDir(backupDir);
    reopenDatabase(liveDbPath);
    sessionManager.init();

    app = await createApp({ enableStatic: false });

    const adminAuth = authService.authenticateUser({ username: 'admin', password: 'dssc2026' })!;
    adminToken = adminAuth.token;
    directorToken = authService.authenticateUser({ username: 'director', password: 'dssc2026' })!.token;
  });

  afterAll(async () => {
    delete process.env.BACKUP_RETENTION_COUNT;
    sessionManager.stopAllTimers();
    if (app) await app.close();
    backupManager.setBackupDir(null);
    reopenDatabase(':memory:');
    closeDatabase();
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // Ignore cleanup failures on Windows handle lag
    }
  });

  it('1. Creates consistent online SQLite backup, verifies integrity, and records SHA-256 checksum', async () => {
    const ses = sessionManager.createSession({
      name: 'BACKUP BASELINE EXERCISE',
      scenarioId: '11111111-0001-0001-0001-000000000001',
      seed: 1337,
      tickRateMs: 1000,
      createdBy: 'Admin',
    });

    for (let i = 0; i < 5; i++) {
      sessionManager.stepSession(ses.id);
    }

    db.prepare(`
      INSERT INTO decisions (id, session_id, user_id, role, tick, decision_type, target_id, parameters_json, rationale, confidence, information_quality, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'dec-bak-1',
      ses.id,
      'usr-hq-cmd',
      'HQ_COMMANDER',
      4,
      'REDEPLOY',
      null,
      '{}',
      'Preserved baseline decision',
      0.85,
      0.8,
      new Date().toISOString()
    );

    const aarRes = await app.inject({
      method: 'GET',
      url: `/api/aar/${ses.id}`,
      headers: { authorization: `Bearer ${directorToken}` },
    });
    expect(aarRes.statusCode).toBe(200);

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/admin/backups',
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { notes: 'Baseline before test mutations' },
    });
    expect(createRes.statusCode).toBe(200);
    const { backup } = JSON.parse(createRes.body);

    expect(backup.filename).toMatch(/^ps26248-backup-\d{8}-\d{6}-[a-f0-9]+\.db$/);
    expect(backup.status).toBe('VERIFIED');
    expect(backup.sha256).toHaveLength(64);
    expect(backup.schemaVersion).toBe(LATEST_SCHEMA_VERSION);

    const verifyRes = await app.inject({
      method: 'POST',
      url: `/api/admin/backups/${backup.filename}/verify`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(verifyRes.statusCode).toBe(200);
    const { verification } = JSON.parse(verifyRes.body);
    expect(verification.valid).toBe(true);
    expect(verification.integrityCheck).toBe('ok');
    expect(verification.tableCounts.sessions).toBeGreaterThanOrEqual(1);
    expect(verification.tableCounts.aar_reports).toBeGreaterThanOrEqual(1);
  });

  it('2. Rejects invalid, corrupt, checksum-tampered, and unconfirmed restore attempts safely', async () => {
    // A. Corrupt garbage file
    const corruptName = 'ps26248-backup-corrupt-test.db';
    fs.writeFileSync(path.join(backupDir, corruptName), 'NOT A SQLITE DATABASE AT ALL - CORRUPT BYTES', 'utf8');

    const verifyCorrupt = await app.inject({
      method: 'POST',
      url: `/api/admin/backups/${corruptName}/verify`,
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(verifyCorrupt.statusCode).toBe(200);
    const corruptBody = JSON.parse(verifyCorrupt.body);
    expect(corruptBody.verification.valid).toBe(false);

    // Unconfirmed restore blocked (400)
    const unconfirmed = await app.inject({
      method: 'POST',
      url: `/api/admin/backups/${corruptName}/restore`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: {},
    });
    expect(unconfirmed.statusCode).toBe(400);

    // Confirmed restore of corrupt file rejected BEFORE touching live DB (422)
    const liveCountBefore = (db.prepare('SELECT COUNT(*) as c FROM sessions').get() as { c: number }).c;
    const corruptRestore = await app.inject({
      method: 'POST',
      url: `/api/admin/backups/${corruptName}/restore`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { confirmRestore: true },
    });
    expect(corruptRestore.statusCode).toBe(422);
    const liveCountAfter = (db.prepare('SELECT COUNT(*) as c FROM sessions').get() as { c: number }).c;
    expect(liveCountAfter).toBe(liveCountBefore);

    // B. Tamper check: flip bytes inside a copy of a real verified backup
    const validBak = await backupManager.createBackup('usr-admin', 'For tamper test');
    const validPath = backupManager.resolveSafeBackupPath(validBak.filename);
    const rawBuf = fs.readFileSync(validPath);
    rawBuf[rawBuf.length - 17] = rawBuf[rawBuf.length - 17] ^ 0xff;
    fs.writeFileSync(validPath, rawBuf);

    const tamperVerify = backupManager.verifyBackup(validBak.filename);
    expect(tamperVerify.valid).toBe(false);
    expect(tamperVerify.checksumMatched).toBe(false);
  });

  it('3. Cleans interrupted .tmp artifacts without polluting backup list', async () => {
    const tmpArtifact = path.join(backupDir, 'ps26248-backup-interrupted-9999.db.tmp');
    fs.writeFileSync(tmpArtifact, 'partial SQLite write before crash');
    expect(fs.existsSync(tmpArtifact)).toBe(true);

    const listed = backupManager.listBackups();
    expect(listed.some((b) => b.filename.endsWith('.tmp'))).toBe(false);

    const cleaned = backupManager.cleanupInterruptedBackups();
    expect(cleaned).toContain('ps26248-backup-interrupted-9999.db.tmp');
    expect(fs.existsSync(tmpArtifact)).toBe(false);
  });

  it('4. Restores valid backup atomically and preserves sessions, decisions, and AAR reports', async () => {
    // Capture clean verified backup with 1 known session + AAR
    const baselineBackup = await backupManager.createBackup('usr-admin', 'Clean restore point');

    // Mutate live database by creating a post-backup session that must disappear after restore
    const postSes = sessionManager.createSession({
      name: 'POST BACKUP EPHEMERAL SESSION',
      scenarioId: '11111111-0001-0001-0001-000000000001',
      seed: 9999,
      tickRateMs: 1000,
      createdBy: 'Admin',
    });
    expect(sessionManager.getSession(postSes.id)).toBeDefined();

    // Execute restore via HTTP API (verifying full stack: admin auth + safety backup + swap + sessionManager.init)
    const restoreRes = await app.inject({
      method: 'POST',
      url: `/api/admin/backups/${baselineBackup.filename}/restore`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { confirmRestore: true },
    });
    expect(restoreRes.statusCode).toBe(200);
    const { restore } = JSON.parse(restoreRes.body);
    expect(restore.success).toBe(true);
    expect(restore.safetyBackupFilename).toMatch(/-pre-restore\.db$/);
    expect(restore.currentSchemaVersion).toBe(LATEST_SCHEMA_VERSION);

    // Ephemeral post-backup session must be gone; original baseline session + decision + AAR must exist!
    expect(sessionManager.getSession(postSes.id)).toBeUndefined();
    const restoredDecisions = db.prepare("SELECT * FROM decisions WHERE id = 'dec-bak-1'").all();
    expect(restoredDecisions).toHaveLength(1);
    const restoredAARs = db.prepare('SELECT * FROM aar_reports').all();
    expect(restoredAARs.length).toBeGreaterThanOrEqual(1);
    expect(getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
  });

  it('5. Enforces configurable backup retention count and supports schema migration forward upgrade on older backup', async () => {
    // First remove older test artifacts so retention check starts clean
    for (const bak of backupManager.listBackups()) {
      if (bak.existsOnDisk && bak.kind === 'manual') {
        backupManager.deleteBackup(bak.filename, 'usr-admin');
      }
    }

    process.env.BACKUP_RETENTION_COUNT = '2';
    const b1 = await backupManager.createBackup('usr-admin', 'Retention 1');
    await new Promise((r) => setTimeout(r, 15));
    const b2 = await backupManager.createBackup('usr-admin', 'Retention 2');
    await new Promise((r) => setTimeout(r, 15));
    const b3 = await backupManager.createBackup('usr-admin', 'Retention 3');

    const remainingManual = backupManager.listBackups().filter((b) => b.existsOnDisk && b.kind === 'manual');
    expect(remainingManual).toHaveLength(2);
    const remainingNames = remainingManual.map((b) => b.filename);
    expect(remainingNames).toContain(b3.filename);
    expect(remainingNames).toContain(b2.filename);
    expect(remainingNames).not.toContain(b1.filename);

    // Test forward schema migration during restore from simulated v2 backup
    delete process.env.BACKUP_RETENTION_COUNT;
    const compatBak = await backupManager.createBackup('usr-admin', 'Simulated v2 schema backup');
    const compatPath = backupManager.resolveSafeBackupPath(compatBak.filename);
    const { DatabaseSync } = getSqliteModule();
    const oldDb = new DatabaseSync(compatPath);
    oldDb.exec('DELETE FROM schema_migrations WHERE version >= 3;');
    oldDb.close();

    // Update recorded SHA-256 to match the modified valid v2 SQLite backup file
    const updatedVerification = backupManager.verifyBackupFile(compatPath, compatBak.filename);
    expect(updatedVerification.valid).toBe(true);
    expect(updatedVerification.schemaVersion).toBe(2);
    db.prepare('UPDATE backup_history SET sha256 = ? WHERE filename = ?').run(updatedVerification.sha256, compatBak.filename);

    const upgradedRestore = await backupManager.restoreBackup(compatBak.filename, 'usr-admin', { confirmRestore: true });
    expect(upgradedRestore.restoredSchemaVersion).toBe(2);
    expect(upgradedRestore.currentSchemaVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
  });
});
