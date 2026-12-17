import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  db,
  getRawDatabase,
  getSqliteModule,
  getDatabasePath,
  closeDatabase,
  reopenDatabase,
  LATEST_SCHEMA_VERSION,
} from './db.js';
import { authService } from './auth/service.js';
import { logger, toSafeErrorDetails } from './logger.js';
import { sessionManager } from './session_manager.js';
import { replayManager } from './replay_manager.js';

const SQLITE_MAGIC_HEADER = 'SQLite format 3\0';
const SAFE_BACKUP_FILENAME_RE = /^ps26248-backup-[A-Za-z0-9_-]+\.db$/;
const REQUIRED_TABLES = [
  'users',
  'sessions',
  'sim_events',
  'aar_reports',
  'schema_migrations',
  'custom_scenarios',
  'decisions',
  'rooms',
];

export interface BackupMetadata {
  id: string;
  filename: string;
  sizeBytes: number;
  sha256: string;
  status: string;
  schemaVersion: number;
  createdBy: string | null;
  notes: string | null;
  createdAt: string;
  kind: 'manual' | 'safety';
  existsOnDisk: boolean;
}

export interface BackupVerificationResult {
  valid: boolean;
  filename: string;
  sizeBytes: number;
  sha256: string;
  expectedSha256?: string;
  checksumMatched: boolean;
  integrityCheck: string;
  schemaVersion: number;
  compatibleSchema: boolean;
  missingTables: string[];
  tableCounts: Record<string, number>;
  error?: string;
}

export interface RestoreResult {
  success: boolean;
  restoredFrom: string;
  safetyBackupFilename: string | null;
  restoredSchemaVersion: number;
  currentSchemaVersion: number;
  restoredCounts: Record<string, number>;
  restoredAt: string;
}

function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const buf = fs.readFileSync(filePath);
  hash.update(buf);
  return hash.digest('hex');
}

function formatBackupTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}-` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`
  );
}

class BackupManager {
  private backupDirOverride: string | null = null;
  private operationInProgress = false;

  public setBackupDir(dir: string | null): void {
    this.backupDirOverride = dir ? path.resolve(dir) : null;
  }

  public getBackupDir(): string {
    const dir = this.backupDirOverride
      ? this.backupDirOverride
      : process.env.BACKUP_DIR
      ? path.resolve(process.env.BACKUP_DIR)
      : getDatabasePath() !== ':memory:'
      ? path.join(path.dirname(getDatabasePath()), 'backups')
      : path.join(os.tmpdir(), 'ps26248-backups');

    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  public getRetentionCount(): number {
    const parsed = parseInt(process.env.BACKUP_RETENTION_COUNT || '10', 10);
    if (!Number.isFinite(parsed) || parsed < 1) return 10;
    return Math.min(1000, parsed);
  }

  /**
   * Strictly validate backup filenames and resolve inside the backup directory (no traversal).
   */
  public resolveSafeBackupPath(filename: string): string {
    if (
      typeof filename !== 'string' ||
      !filename ||
      filename.includes('..') ||
      filename.includes('/') ||
      filename.includes('\\') ||
      filename.includes('\0') ||
      !SAFE_BACKUP_FILENAME_RE.test(filename)
    ) {
      throw new Error('Invalid backup filename format');
    }

    const baseDir = path.resolve(this.getBackupDir());
    const resolved = path.resolve(baseDir, filename);
    if (!resolved.startsWith(baseDir + path.sep)) {
      throw new Error('Path traversal attempt rejected');
    }
    return resolved;
  }

  /**
   * Clean up orphaned partial/interrupted temporary files (.tmp, .restore-tmp) in the backup directory.
   */
  public cleanupInterruptedBackups(): string[] {
    if (this.operationInProgress) return [];
    const dir = this.getBackupDir();
    const cleaned: string[] = [];

    try {
      const entries = fs.readdirSync(dir);
      for (const name of entries) {
        if (name.endsWith('.tmp') || name.endsWith('.restore-tmp')) {
          const fullPath = path.join(dir, name);
          try {
            fs.unlinkSync(fullPath);
            cleaned.push(name);
            logger.warn('BACKUP', 'INTERRUPTED_BACKUP_CLEANED', `Removed incomplete temporary backup artifact ${name}`);
          } catch (err) {
            logger.warn('BACKUP', 'TEMP_CLEANUP_FAILED', `Could not remove temporary backup ${name}`, {
              details: toSafeErrorDetails(err),
            });
          }
        }
      }
    } catch {
      // Ignore if dir unreadable
    }

    return cleaned;
  }

  private getExpectedSha256(filename: string): string | undefined {
    try {
      const row = db
        .prepare('SELECT sha256 FROM backup_history WHERE filename = ? ORDER BY created_at DESC LIMIT 1')
        .get(filename) as { sha256: string } | undefined;
      return row?.sha256;
    } catch {
      return undefined;
    }
  }

  /**
   * Validate an arbitrary backup file cleanly before displaying or restoring.
   */
  public verifyBackupFile(filePath: string, filenameForReport?: string, expectedSha256?: string): BackupVerificationResult {
    const filename = filenameForReport || path.basename(filePath);
    const result: BackupVerificationResult = {
      valid: false,
      filename,
      sizeBytes: 0,
      sha256: '',
      ...(expectedSha256 ? { expectedSha256 } : {}),
      checksumMatched: true,
      integrityCheck: 'FAILED',
      schemaVersion: 0,
      compatibleSchema: false,
      missingTables: [...REQUIRED_TABLES],
      tableCounts: {},
    };

    if (!fs.existsSync(filePath)) {
      result.error = 'Backup file does not exist';
      return result;
    }

    const stat = fs.statSync(filePath);
    result.sizeBytes = stat.size;
    if (!stat.isFile() || stat.size < 4096) {
      result.error = 'Backup file is empty or truncated below minimum SQLite page size';
      return result;
    }

    // Verify 16-byte SQLite header magic bytes before opening
    const fd = fs.openSync(filePath, 'r');
    try {
      const headerBuf = Buffer.alloc(16);
      const bytesRead = fs.readSync(fd, headerBuf, 0, 16, 0);
      if (bytesRead < 16 || headerBuf.toString('utf8') !== SQLITE_MAGIC_HEADER) {
        result.error = 'Invalid file header: not a valid SQLite 3 database';
        return result;
      }
    } finally {
      fs.closeSync(fd);
    }

    result.sha256 = computeFileSha256(filePath);
    if (expectedSha256 && result.sha256 !== expectedSha256) {
      result.checksumMatched = false;
      result.error = 'SHA-256 integrity checksum mismatch (file may be corrupted or modified)';
      return result;
    }

    const { DatabaseSync } = getSqliteModule();
    let checkDb: any = null;
    try {
      checkDb = new DatabaseSync(filePath, { readOnly: true });
      const integrityRow = checkDb.prepare('PRAGMA integrity_check;').get() as { integrity_check?: string } | undefined;
      result.integrityCheck = integrityRow?.integrity_check || 'unknown';
      if (result.integrityCheck !== 'ok') {
        result.error = `SQLite PRAGMA integrity_check failed: ${result.integrityCheck}`;
        return result;
      }

      const tableRows = checkDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>;
      const present = new Set(tableRows.map((r) => r.name));
      result.missingTables = REQUIRED_TABLES.filter((t) => !present.has(t));
      if (result.missingTables.length > 0) {
        result.error = `Backup is missing required application tables: ${result.missingTables.join(', ')}`;
        return result;
      }

      const verRow = checkDb
        .prepare('SELECT MAX(version) as v FROM schema_migrations')
        .get() as { v: number | null } | undefined;
      result.schemaVersion = verRow?.v ?? 0;
      result.compatibleSchema = result.schemaVersion >= 1 && result.schemaVersion <= LATEST_SCHEMA_VERSION;
      if (!result.compatibleSchema) {
        result.error = `Incompatible backup schema version v${result.schemaVersion} (supported: 1..${LATEST_SCHEMA_VERSION})`;
        return result;
      }

      const countTables = ['users', 'custom_scenarios', 'rooms', 'sessions', 'sim_events', 'decisions', 'aar_reports'];
      for (const tbl of countTables) {
        if (present.has(tbl)) {
          const row = checkDb.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as { c: number };
          result.tableCounts[tbl] = row.c;
        }
      }

      result.valid = true;
      return result;
    } catch (err) {
      result.error = err instanceof Error ? err.message : 'Unable to open SQLite backup database';
      return result;
    } finally {
      if (checkDb) {
        try {
          checkDb.close();
        } catch {
          // Ignore close errors
        }
      }
    }
  }

  public verifyBackup(filename: string): BackupVerificationResult {
    const filePath = this.resolveSafeBackupPath(filename);
    const expectedSha = this.getExpectedSha256(filename);
    return this.verifyBackupFile(filePath, filename, expectedSha);
  }

  /**
   * Create a consistent online SQLite backup via node:sqlite `backup()`.
   * Uses a `.tmp` staging file so interrupted backups never corrupt or appear as complete backups.
   */
  public async createBackup(
    actorUserId: string,
    notes?: string,
    kind: 'manual' | 'safety' = 'manual'
  ): Promise<BackupMetadata> {
    if (this.operationInProgress) {
      throw new Error('Another backup or restore operation is already in progress');
    }
    this.operationInProgress = true;
    try {
      return await this.createBackupUnlocked(actorUserId, notes, kind, true);
    } finally {
      this.operationInProgress = false;
    }
  }

  private async createBackupUnlocked(
    actorUserId: string,
    notes: string | undefined,
    kind: 'manual' | 'safety',
    applyRetention: boolean
  ): Promise<BackupMetadata> {
    const dir = this.getBackupDir();
    // Clean any orphaned stale .tmp artifacts from prior interrupted runs
    for (const entry of fs.readdirSync(dir)) {
      if (entry.endsWith('.tmp') || entry.endsWith('.restore-tmp')) {
        try {
          fs.unlinkSync(path.join(dir, entry));
        } catch {
          // Ignore
        }
      }
    }

    const suffix = crypto.randomBytes(3).toString('hex');
    const stamp = formatBackupTimestamp();
    const filename =
      kind === 'safety'
        ? `ps26248-backup-${stamp}-${suffix}-pre-restore.db`
        : `ps26248-backup-${stamp}-${suffix}.db`;

    const finalPath = this.resolveSafeBackupPath(filename);
    const tmpPath = `${finalPath}.tmp`;

    if (fs.existsSync(finalPath)) {
      throw new Error(`Backup collision detected for ${filename}; refusing overwrite`);
    }

    const { backup } = getSqliteModule();
    try {
      await backup(getRawDatabase(), tmpPath);

      const verification = this.verifyBackupFile(tmpPath, filename);
      if (!verification.valid) {
        throw new Error(verification.error || 'Newly created backup failed integrity verification');
      }

      fs.renameSync(tmpPath, finalPath);

      const id = `bak-${crypto.randomUUID().substring(0, 12)}`;
      const now = new Date().toISOString();
      const safeNotes = (notes || (kind === 'safety' ? 'Pre-restore safety snapshot' : 'Manual operator backup')).slice(0, 300);

      db.prepare(`
        INSERT INTO backup_history (id, filename, size_bytes, sha256, status, schema_version, created_by, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        filename,
        verification.sizeBytes,
        verification.sha256,
        'VERIFIED',
        verification.schemaVersion,
        actorUserId,
        safeNotes,
        now
      );

      authService.logAudit(actorUserId, 'BACKUP_CREATED', 'BACKUP', filename, {
        sizeBytes: verification.sizeBytes,
        schemaVersion: verification.schemaVersion,
        kind,
      });

      logger.audit('BACKUP', 'BACKUP_CREATED', `Verified SQLite backup created: ${filename}`, {
        details: {
          filename,
          sizeBytes: verification.sizeBytes,
          schemaVersion: verification.schemaVersion,
          kind,
          actorUserId,
        },
      });

      if (applyRetention && kind === 'manual') {
        this.enforceRetention(filename);
      }

      return {
        id,
        filename,
        sizeBytes: verification.sizeBytes,
        sha256: verification.sha256,
        status: 'VERIFIED',
        schemaVersion: verification.schemaVersion,
        createdBy: actorUserId,
        notes: safeNotes,
        createdAt: now,
        kind,
        existsOnDisk: true,
      };
    } catch (err) {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // Ignore cleanup error
        }
      }
      logger.error('BACKUP', 'BACKUP_FAILED', 'SQLite backup creation failed cleanly without affecting live database', {
        details: toSafeErrorDetails(err),
      });
      throw err;
    }
  }

  public enforceRetention(protectedFilename?: string): string[] {
    const retention = this.getRetentionCount();
    const backups = this.listBackups().filter((b) => b.existsOnDisk && b.kind === 'manual');
    if (backups.length <= retention) return [];

    const toPrune = backups.slice(retention);
    const pruned: string[] = [];

    for (const bak of toPrune) {
      if (bak.filename === protectedFilename) continue;
      try {
        const fullPath = this.resolveSafeBackupPath(bak.filename);
        if (fs.existsSync(fullPath)) {
          fs.unlinkSync(fullPath);
        }
        db.prepare("UPDATE backup_history SET status = 'PRUNED_RETENTION' WHERE filename = ?").run(bak.filename);
        pruned.push(bak.filename);
      } catch (err) {
        logger.warn('BACKUP', 'BACKUP_RETENTION_PRUNE_FAILED', `Failed pruning old backup ${bak.filename}`, {
          details: toSafeErrorDetails(err),
        });
      }
    }

    if (pruned.length > 0) {
      logger.info('BACKUP', 'BACKUP_RETENTION_APPLIED', `Pruned ${pruned.length} backups exceeding retention limit (${retention})`, {
        details: { pruned, retention },
      });
    }
    return pruned;
  }

  public listBackups(): BackupMetadata[] {
    const dir = this.getBackupDir();
    const filesOnDisk = new Set<string>();
    try {
      for (const name of fs.readdirSync(dir)) {
        if (SAFE_BACKUP_FILENAME_RE.test(name)) {
          filesOnDisk.add(name);
        }
      }
    } catch {
      // Ignore
    }

    let historyRows: any[] = [];
    try {
      historyRows = db
        .prepare('SELECT * FROM backup_history ORDER BY created_at DESC')
        .all() as any[];
    } catch {
      historyRows = [];
    }

    const seen = new Set<string>();
    const results: BackupMetadata[] = [];

    for (const row of historyRows) {
      if (seen.has(row.filename)) continue;
      seen.add(row.filename);
      const existsOnDisk = filesOnDisk.has(row.filename);
      results.push({
        id: row.id,
        filename: row.filename,
        sizeBytes: row.size_bytes,
        sha256: row.sha256,
        status: existsOnDisk ? row.status : row.status === 'PRUNED_RETENTION' ? 'PRUNED_RETENTION' : 'MISSING_ON_DISK',
        schemaVersion: row.schema_version,
        createdBy: row.created_by,
        notes: row.notes,
        createdAt: row.created_at,
        kind: String(row.filename).includes('-pre-restore.db') ? 'safety' : 'manual',
        existsOnDisk,
      });
    }

    // Include valid backup files placed in directory even if not recorded in current DB history
    for (const fname of filesOnDisk) {
      if (seen.has(fname)) continue;
      const fullPath = path.join(dir, fname);
      const stat = fs.statSync(fullPath);
      results.push({
        id: `disk-${fname}`,
        filename: fname,
        sizeBytes: stat.size,
        sha256: computeFileSha256(fullPath),
        status: 'UNVERIFIED_EXTERNAL',
        schemaVersion: 0,
        createdBy: null,
        notes: 'Discovered in backup directory',
        createdAt: stat.mtime.toISOString(),
        kind: fname.includes('-pre-restore.db') ? 'safety' : 'manual',
        existsOnDisk: true,
      });
    }

    results.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return results;
  }

  /**
   * Safely restore the live SQLite database from a verified backup file.
   * Rejects invalid/corrupt backups BEFORE pausing active sessions or altering live DB files.
   */
  public async restoreBackup(
    filename: string,
    actorUserId: string,
    options?: { confirmRestore?: boolean }
  ): Promise<RestoreResult> {
    if (!options?.confirmRestore) {
      throw new Error('Explicit restore confirmation is required (confirmRestore: true) to prevent accidental overwrite.');
    }

    const liveDbPath = getDatabasePath();
    if (!liveDbPath || liveDbPath === ':memory:') {
      throw new Error('Live restore is only supported for file-backed SQLite databases (not :memory:).');
    }

    if (this.operationInProgress) {
      throw new Error('Another backup or restore operation is already in progress');
    }
    this.operationInProgress = true;

    const backupPath = this.resolveSafeBackupPath(filename);
    const verification = this.verifyBackupFile(backupPath, filename, this.getExpectedSha256(filename));
    if (!verification.valid) {
      this.operationInProgress = false;
      logger.security('BACKUP', 'RESTORE_REJECTED_INVALID_BACKUP', `Rejected restore from invalid backup ${filename}`, {
        details: { filename, reason: verification.error },
      });
      throw new Error(`Backup verification failed — restore aborted: ${verification.error}`);
    }

    let safetyBackup: BackupMetadata | null = null;
    const rollbackPath = `${liveDbPath}.rollback`;
    const stagedPath = `${liveDbPath}.restore-tmp`;

    try {
      // 1. Capture automatic pre-restore safety backup before touching live DB
      safetyBackup = await this.createBackupUnlocked(
        actorUserId,
        `Automatic pre-restore safety backup before restoring ${filename}`,
        'safety',
        false
      );

      // 2. Halt all simulation tick timers
      sessionManager.stopAllTimers();

      // 3. Close active SQLite connection cleanly (checkpoints WAL)
      closeDatabase();

      // 4. Preserve current DB in rollback slot cleanly
      if (fs.existsSync(rollbackPath)) {
        fs.unlinkSync(rollbackPath);
      }
      if (fs.existsSync(liveDbPath)) {
        fs.copyFileSync(liveDbPath, rollbackPath);
      }

      // 5. Remove stale WAL/SHM files belonging to pre-restore DB
      for (const suffix of ['-wal', '-shm']) {
        const sidecar = `${liveDbPath}${suffix}`;
        if (fs.existsSync(sidecar)) {
          fs.unlinkSync(sidecar);
        }
      }

      // 6. Stage validated backup and atomically swap into live DB path
      fs.copyFileSync(backupPath, stagedPath);
      fs.renameSync(stagedPath, liveDbPath);

      // 7. Reopen DB (runs forward schema migrations automatically if restoring older compatible backup)
      reopenDatabase(liveDbPath);

      // 8. Refresh replay cache & restore session registry from recovered DB
      replayManager.clearCache();
      sessionManager.init();

      if (fs.existsSync(rollbackPath)) {
        fs.unlinkSync(rollbackPath);
      }

      const verRow = db.prepare('SELECT MAX(version) as v FROM schema_migrations').get() as { v: number } | undefined;
      const currentSchemaVersion = verRow?.v ?? LATEST_SCHEMA_VERSION;
      const restoredAt = new Date().toISOString();

      authService.logAudit(actorUserId, 'BACKUP_RESTORED', 'BACKUP', filename, {
        safetyBackupFilename: safetyBackup?.filename || null,
        restoredSchemaVersion: verification.schemaVersion,
        currentSchemaVersion,
      });

      logger.audit('BACKUP', 'BACKUP_RESTORED', `Live database restored cleanly from ${filename}`, {
        details: {
          restoredFrom: filename,
          safetyBackupFilename: safetyBackup?.filename || null,
          restoredSchemaVersion: verification.schemaVersion,
          currentSchemaVersion,
          actorUserId,
        },
      });

      return {
        success: true,
        restoredFrom: filename,
        safetyBackupFilename: safetyBackup?.filename || null,
        restoredSchemaVersion: verification.schemaVersion,
        currentSchemaVersion,
        restoredCounts: verification.tableCounts,
        restoredAt,
      };
    } catch (err) {
      // Roll back to pre-restore DB if swap failed mid-flight
      if (fs.existsSync(stagedPath)) {
        try {
          fs.unlinkSync(stagedPath);
        } catch {
          // Ignore
        }
      }
      if (fs.existsSync(rollbackPath)) {
        try {
          closeDatabase();
          fs.copyFileSync(rollbackPath, liveDbPath);
          fs.unlinkSync(rollbackPath);
          reopenDatabase(liveDbPath);
          sessionManager.init();
        } catch (rollbackErr) {
          logger.error('BACKUP', 'RESTORE_ROLLBACK_FAILED', 'Critical error rolling back failed restore', {
            details: toSafeErrorDetails(rollbackErr),
          });
        }
      } else {
        try {
          reopenDatabase(liveDbPath);
        } catch {
          // Ignore
        }
      }

      logger.error('BACKUP', 'BACKUP_RESTORE_FAILED', `Restore from ${filename} failed`, {
        details: toSafeErrorDetails(err),
      });
      throw err;
    } finally {
      this.operationInProgress = false;
    }
  }

  public deleteBackup(filename: string, actorUserId: string): boolean {
    const filePath = this.resolveSafeBackupPath(filename);
    if (!fs.existsSync(filePath)) {
      return false;
    }
    fs.unlinkSync(filePath);
    try {
      db.prepare("UPDATE backup_history SET status = 'DELETED' WHERE filename = ?").run(filename);
      authService.logAudit(actorUserId, 'BACKUP_DELETED', 'BACKUP', filename);
      logger.audit('BACKUP', 'BACKUP_DELETED', `Deleted backup file ${filename}`, {
        details: { filename, actorUserId },
      });
    } catch {
      // Ignore if DB unavailable
    }
    return true;
  }

  public getStatusSummary() {
    const dir = this.getBackupDir();
    const backups = this.listBackups().filter((b) => b.existsOnDisk);
    const totalSizeBytes = backups.reduce((acc, b) => acc + b.sizeBytes, 0);
    const lastSuccessful = backups.find((b) => b.status === 'VERIFIED' || b.kind === 'manual') || null;
    return {
      backupDirBasename: path.basename(dir),
      retentionCount: this.getRetentionCount(),
      totalBackupsOnDisk: backups.length,
      totalBackupBytes: totalSizeBytes,
      lastSuccessfulBackup: lastSuccessful,
      operationInProgress: this.operationInProgress,
    };
  }
}

export const backupManager = new BackupManager();
