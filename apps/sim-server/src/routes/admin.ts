import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { DATA_CLASSIFICATION_CATALOG, PlayerRoleSchema } from '@ps26248/schema';
import { APP_CONFIG } from '@ps26248/config';
import { requireAuth, enforcePermission } from '../auth/middleware.js';
import { adminActionRateLimiter, exportRateLimiter, hashPassword } from '../auth/crypto.js';
import { authService } from '../auth/service.js';
import { auditService } from '../audit_service.js';
import { retentionManager } from '../retention_manager.js';
import {
  db,
  getDatabasePath,
  isDatabaseHealthy,
  getSchemaVersion,
  getAppliedMigrations,
  checkDatabaseIntegrity,
  LATEST_SCHEMA_VERSION,
} from '../db.js';
import { backupManager } from '../backup_manager.js';
import { roomManager } from '../room_manager.js';
import { sessionManager } from '../session_manager.js';
import { wsMonitor } from '../ws.js';
import { logger, toSafeErrorDetails } from '../logger.js';

function escapeCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '""';
  let str = String(val).replace(/"/g, '""');
  if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
  return `"${str}"`;
}

const SERVER_STARTED_AT = new Date().toISOString();

function getSafeStorageMetrics() {
  const dbPath = getDatabasePath();
  let dbBytes = 0;
  let walBytes = 0;

  if (dbPath !== ':memory:') {
    try {
      if (fs.existsSync(dbPath)) {
        dbBytes = fs.statSync(dbPath).size;
      }
      const walPath = `${dbPath}-wal`;
      if (fs.existsSync(walPath)) {
        walBytes = fs.statSync(walPath).size;
      }
    } catch {
      // Ignore stat error
    }
  }

  const backupSummary = backupManager.getStatusSummary();
  let freeDiskBytes: number | null = null;
  try {
    const statFsTarget = dbPath !== ':memory:' ? path.dirname(dbPath) : backupManager.getBackupDir();
    const statFs = fs.statfsSync(statFsTarget);
    freeDiskBytes = Number(statFs.bavail) * Number(statFs.bsize);
  } catch {
    freeDiskBytes = null;
  }

  return {
    dbBytes,
    walBytes,
    backupBytes: backupSummary.totalBackupBytes,
    freeDiskBytes,
    backupDirBasename: backupSummary.backupDirBasename,
  };
}

export async function adminRoutes(fastify: FastifyInstance) {
  /**
   * GET /api/admin/overview - Administrator Operations & Health Dashboard Data
   */
  fastify.get('/overview', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply)) return;

    const dbHealthy = isDatabaseHealthy();
    const dbPath = getDatabasePath();
    const storage = getSafeStorageMetrics();
    const presence = roomManager.getActivePresenceSummary();
    const rooms = roomManager.listRooms(user);
    const sessions = sessionManager.listSessions();
    const backupSummary = backupManager.getStatusSummary();
    const backups = backupManager.listBackups().slice(0, 15);

    const counts: Record<string, number> = {
      users: 0,
      rooms: 0,
      sessions: 0,
      scenarios: 0,
      simEvents: 0,
      decisions: 0,
      aarReports: 0,
    };

    if (dbHealthy) {
      const tableMap: Array<[string, string]> = [
        ['users', 'users'],
        ['rooms', 'rooms'],
        ['sessions', 'sessions'],
        ['scenarios', 'custom_scenarios'],
        ['simEvents', 'sim_events'],
        ['decisions', 'decisions'],
        ['aarReports', 'aar_reports'],
      ];
      for (const [key, table] of tableMap) {
        try {
          const row = db.prepare(`SELECT COUNT(*) as c FROM ${table}`).get() as { c: number };
          counts[key] = row.c;
        } catch {
          counts[key] = 0;
        }
      }
    }

    let recentAuditLogs: any[] = [];
    let governance: any = null;
    let databaseIntegrity = { ok: false, integrityResult: 'unavailable', fkViolations: -1 };
    let retentionOverview: any = { policies: [], activeHoldsCount: 0 };
    if (dbHealthy) {
      try {
        recentAuditLogs = auditService.query({ page: 1, pageSize: 25 }).items;
        governance = auditService.getGovernanceSummary();
        databaseIntegrity = checkDatabaseIntegrity();
        retentionOverview = {
          policies: retentionManager.listPolicies(),
          activeHoldsCount: retentionManager.listHolds(true).length,
        };
      } catch {
        recentAuditLogs = [];
      }
    }

    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();

    return {
      generatedAt: new Date().toISOString(),
      deployment: {
        name: 'PS 26248 Immersive Multi-Domain Decision-Making Trainer',
        version: process.env.PS26248_VERSION || APP_CONFIG.VERSION,
        buildId: APP_CONFIG.RELEASE_BUILD_ID,
        releaseDate: APP_CONFIG.RELEASE_DATE,
        schemaVersion: getSchemaVersion(),
        nodeVersion: process.version,
        platform: process.platform,
        arch: process.arch,
        hostname: os.hostname(),
        startedAt: SERVER_STARTED_AT,
        uptimeSeconds: Math.round(process.uptime()),
        airGapMode: true,
        aiEnabled: process.env.AI_ENABLED === 'true',
      },
      runtimeConfig: {
        host: process.env.HOST || '0.0.0.0',
        port: parseInt(process.env.PORT || '3001', 10),
        databaseMode: dbPath === ':memory:' ? 'MEMORY' : 'SQLITE_WAL',
        authTokenTtlHours: Math.round(
          parseInt(process.env.AUTH_TOKEN_TTL_MS || String(24 * 60 * 60 * 1000), 10) / 3600000
        ),
        backupRetentionCount: backupSummary.retentionCount,
        corsAllowAll: process.env.ALLOW_ALL_ORIGINS === 'true',
        allowedOriginsCount: process.env.ALLOWED_ORIGINS
          ? process.env.ALLOWED_ORIGINS.split(',').filter(Boolean).length
          : 0,
      },
      server: {
        status: dbHealthy ? 'OPERATIONAL' : 'DEGRADED',
        wsStats: wsMonitor.getStats(),
        memoryUsageMb: {
          rss: Math.round(mem.rss / (1024 * 1024)),
          heapUsed: Math.round(mem.heapUsed / (1024 * 1024)),
          heapTotal: Math.round(mem.heapTotal / (1024 * 1024)),
        },
        cpuUsageMs: {
          user: Math.round(cpu.user / 1000),
          system: Math.round(cpu.system / 1000),
        },
        runtimeMetrics: sessionManager.getRuntimeMetrics(),
      },
      recovery: sessionManager.getRecoverySummary(),
      database: {
        healthy: dbHealthy,
        pathBasename: dbPath === ':memory:' ? ':memory:' : path.basename(dbPath),
        journalMode: dbPath === ':memory:' ? 'MEMORY' : 'WAL',
        schemaVersion: getSchemaVersion(),
        latestSchemaVersion: LATEST_SCHEMA_VERSION,
        migrations: getAppliedMigrations(),
        counts,
      },
      storage,
      presence: {
        activeRoomsCount: presence.activeRoomsCount,
        onlineParticipantsCount: presence.onlineParticipantsCount,
        roomPresence: presence.roomPresence,
      },
      rooms: rooms.map((r) => ({
        id: r.id,
        name: r.name,
        joinCode: r.joinCode,
        status: r.status,
        scenarioTitle: r.scenarioTitle,
        sessionId: r.sessionId,
        memberCount: r.members.length,
        onlineCount: r.members.filter((m) => m.isOnline).length,
        participantLimit: r.participantLimit,
      })),
      sessions,
      backups: {
        summary: backupSummary,
        items: backups,
      },
      recentErrors: logger.getRecentErrors(40),
      recentAuditLogs,
      governance,
      databaseIntegrity,
      retention: retentionOverview,
      dataClassificationCatalog: DATA_CLASSIFICATION_CATALOG,
    };
  });

  // ── Phase 13: Governance Data Classification Catalog ───────────────────────
  fastify.get('/classification', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;
    return { catalog: DATA_CLASSIFICATION_CATALOG };
  });

  // ── Phase 13: Audit Search, Integrity Verification & Export ────────────────
  fastify.get('/audit', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const q = request.query as {
      eventId?: string;
      actor?: string;
      action?: string;
      resourceType?: string;
      resourceId?: string;
      sessionId?: string;
      roomId?: string;
      result?: 'SUCCESS' | 'FAILURE';
      from?: string;
      to?: string;
      page?: string;
      pageSize?: string;
    };

    const pageResult = auditService.query({
      eventId: q.eventId,
      actor: q.actor,
      action: q.action,
      resourceType: q.resourceType,
      resourceId: q.resourceId,
      sessionId: q.sessionId,
      roomId: q.roomId,
      result: q.result,
      from: q.from,
      to: q.to,
      page: q.page ? parseInt(q.page, 10) : 1,
      pageSize: q.pageSize ? parseInt(q.pageSize, 10) : 25,
    });
    return pageResult;
  });

  fastify.get('/audit/verify', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const q = request.query as { expectedHeadSeq?: string; expectedHeadHash?: string };
    const anchor =
      q.expectedHeadSeq || q.expectedHeadHash
        ? {
            expectedHeadSeq: q.expectedHeadSeq ? parseInt(q.expectedHeadSeq, 10) : undefined,
            expectedHeadHash: q.expectedHeadHash,
          }
        : undefined;

    const report = auditService.verifyChain(anchor);
    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'AUDIT_INTEGRITY_VERIFIED',
      resourceType: 'AUDIT_LEDGER',
      resourceId: String(report.headSeqNum),
      result: report.valid ? 'SUCCESS' : 'FAILURE',
      correlationId: (request as any).correlationId,
      classification: 'SYSTEM_SENSITIVE',
      details: {
        valid: report.valid,
        totalChecked: report.totalChecked,
        seqGapsDetected: report.seqGapsDetected,
        brokenLinksDetected: report.brokenLinksDetected,
        modifiedRecordsDetected: report.modifiedRecordsDetected,
      },
    });
    return { verification: report };
  });

  fastify.get('/audit/export', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;
    if (!exportRateLimiter.attempt(`${user.id}:export`)) {
      return reply.code(429).send({ error: 'Audit export rate limit exceeded.' });
    }

    const q = request.query as {
      format?: 'json' | 'csv';
      action?: string;
      actor?: string;
      result?: 'SUCCESS' | 'FAILURE';
      from?: string;
      to?: string;
    };

    const bundle = auditService.buildExportBundle(
      {
        action: q.action,
        actor: q.actor,
        result: q.result,
        from: q.from,
        to: q.to,
      },
      user.id
    );

    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'AUDIT_EXPORTED',
      resourceType: 'AUDIT_LEDGER',
      resourceId: `seq-1-${bundle.chainVerificationAtExport.headSeqNum}`,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'RESTRICTED',
      details: {
        format: q.format === 'csv' ? 'CSV' : 'JSON',
        recordCount: bundle.recordCount,
        exportDigestSha256: bundle.exportDigestSha256,
      },
    });

    if (q.format === 'csv') {
      const lines = [
        'SeqNum,EventID,Timestamp,ActorUserId,ActorRole,Action,ResourceType,ResourceId,SessionId,RoomId,Result,CorrelationId,Classification,PrevHash,RecordHash',
        ...bundle.records.map((r) =>
          [
            r.seqNum,
            escapeCsvCell(r.id),
            escapeCsvCell(r.timestamp),
            escapeCsvCell(r.actorUserId),
            escapeCsvCell(r.actorRole),
            escapeCsvCell(r.action),
            escapeCsvCell(r.resourceType),
            escapeCsvCell(r.resourceId || ''),
            escapeCsvCell(r.sessionId || ''),
            escapeCsvCell(r.roomId || ''),
            escapeCsvCell(r.result),
            escapeCsvCell(r.correlationId),
            escapeCsvCell(r.classification),
            escapeCsvCell(r.prevHash),
            escapeCsvCell(r.recordHash),
          ].join(',')
        ),
      ];
      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', 'attachment; filename="DSSC_AUDIT_LEDGER.csv"')
        .header('X-PS26248-Classification', 'RESTRICTED')
        .header('X-PS26248-Export-Sha256', bundle.exportDigestSha256);
      return lines.join('\n');
    }

    reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="DSSC_AUDIT_LEDGER.json"')
      .header('X-PS26248-Classification', 'RESTRICTED')
      .header('X-PS26248-Export-Sha256', bundle.exportDigestSha256);
    return bundle;
  });

  fastify.post('/audit/verify-export', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const body = (request.body || {}) as { records?: any[]; exportDigestSha256?: string };
    const result = auditService.verifyExportBundle(body);
    return { verification: result };
  });

  fastify.get('/audit/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const { id } = request.params as { id: string };
    const detail = auditService.getByIdWithRelated(id);
    if (!detail) {
      return reply.code(404).send({ error: 'Audit event not found' });
    }
    return detail;
  });

  // Explicitly forbid editing or deleting audit history through application APIs (even for ADMIN)
  for (const method of ['PUT', 'PATCH', 'DELETE'] as const) {
    fastify.route({
      method,
      url: '/audit/:id',
      handler: async (request, reply) => {
        const user = await requireAuth(request, reply);
        if (!user) return;
        const { id } = request.params as { id: string };
        auditService.record({
          actorUserId: user.id,
          actorRole: user.systemRole,
          action: 'AUDIT_MODIFICATION_BLOCKED',
          resourceType: 'AUDIT_LEDGER',
          resourceId: id,
          result: 'FAILURE',
          correlationId: (request as any).correlationId,
          classification: 'SYSTEM_SENSITIVE',
          details: { method },
        });
        return reply.code(403).send({ error: 'Audit history is strictly append-only; application-level modification or deletion is forbidden.' });
      },
    });
  }

  // ── Phase 13: User Account Governance & Profile Correction ─────────────────
  fastify.get('/users', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const users = db
      .prepare('SELECT id, username, display_name, rank, default_role, system_role, preferred_lang, COALESCE(is_active, 1) as is_active, created_at, updated_at FROM users ORDER BY username ASC')
      .all();
    return { users };
  });

  fastify.post('/users', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;
    if (!adminActionRateLimiter.attempt(`user:${user.id}`)) {
      return reply.code(429).send({ error: 'Rate limit exceeded for user account operations.' });
    }

    const body = (request.body || {}) as {
      username?: string;
      displayName?: string;
      rank?: string;
      defaultRole?: string;
      systemRole?: 'ADMIN' | 'INSTRUCTOR' | 'TRAINEE' | 'OBSERVER';
      password?: string;
      preferredLang?: 'en' | 'hi';
    };

    const username = body.username?.trim();
    const displayName = body.displayName?.trim();
    const rank = body.rank?.trim() || 'Officer';
    const systemRole = body.systemRole || 'TRAINEE';
    const defaultRole = body.defaultRole || 'HQ_COMMANDER';
    const password = body.password || '';

    if (!username || !/^[a-zA-Z0-9_.-]{3,32}$/.test(username) || !displayName || displayName.length > 80) {
      return reply.code(400).send({ error: 'Valid alphanumeric username (3-32 chars) and displayName required.' });
    }
    if (password.length < 6) {
      return reply.code(400).send({ error: 'Password must be at least 6 characters long.' });
    }
    if (!['ADMIN', 'INSTRUCTOR', 'TRAINEE', 'OBSERVER'].includes(systemRole)) {
      return reply.code(400).send({ error: 'Invalid systemRole.' });
    }
    if (!PlayerRoleSchema.safeParse(defaultRole).success) {
      return reply.code(400).send({ error: 'Invalid defaultRole.' });
    }

    const exists = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (exists) {
      return reply.code(409).send({ error: 'Username already registered.' });
    }

    const id = `usr-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const { hash, salt } = hashPassword(password);
    const lang = body.preferredLang === 'hi' ? 'hi' : 'en';

    db.prepare(`
      INSERT INTO users (id, username, display_name, rank, default_role, system_role, preferred_lang, is_active, updated_at, password_hash, salt, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
    `).run(id, username, displayName, rank, defaultRole, systemRole, lang, now, hash, salt, now);

    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'USER_CREATED',
      resourceType: 'USER',
      resourceId: id,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INTERNAL',
      details: { username, systemRole, defaultRole },
    });

    return {
      user: {
        id,
        username,
        displayName,
        rank,
        defaultRole,
        systemRole,
        preferredLang: lang,
        isActive: true,
        createdAt: now,
      },
    };
  });

  fastify.patch('/users/:id', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const { id } = request.params as { id: string };
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    if (!existing) {
      return reply.code(404).send({ error: 'User not found' });
    }

    const body = (request.body || {}) as {
      displayName?: string;
      rank?: string;
      defaultRole?: string;
      systemRole?: 'ADMIN' | 'INSTRUCTOR' | 'TRAINEE' | 'OBSERVER';
      isActive?: boolean;
    };

    const nextName = body.displayName !== undefined ? body.displayName.trim() : existing.display_name;
    const nextRank = body.rank !== undefined ? body.rank.trim() : existing.rank;
    const nextDefRole = body.defaultRole ?? existing.default_role;
    const nextSysRole = body.systemRole ?? existing.system_role;
    const nextActive = body.isActive !== undefined ? Boolean(body.isActive) : existing.is_active !== 0;

    if (!nextName || nextName.length > 80 || !nextRank || nextRank.length > 40) {
      return reply.code(400).send({ error: 'Valid displayName and rank required.' });
    }
    if (!['ADMIN', 'INSTRUCTOR', 'TRAINEE', 'OBSERVER'].includes(nextSysRole) || !PlayerRoleSchema.safeParse(nextDefRole).success) {
      return reply.code(400).send({ error: 'Invalid role parameters.' });
    }

    const now = new Date().toISOString();
    db.prepare(`
      UPDATE users
      SET display_name = ?, rank = ?, default_role = ?, system_role = ?, is_active = ?, updated_at = ?
      WHERE id = ?
    `).run(nextName, nextRank, nextDefRole, nextSysRole, nextActive ? 1 : 0, now, id);

    if (!nextActive) {
      authService.revokeAllUserTokens(id);
    }

    auditService.record({
      actorUserId: user.id,
      actorRole: user.systemRole,
      action: 'USER_PROFILE_CORRECTED',
      resourceType: 'USER',
      resourceId: id,
      result: 'SUCCESS',
      correlationId: (request as any).correlationId,
      classification: 'INTERNAL',
      details: {
        targetUsername: existing.username,
        updatedSystemRole: nextSysRole,
        updatedDefaultRole: nextDefRole,
        isActive: nextActive,
      },
    });

    return {
      user: {
        id,
        username: existing.username,
        displayName: nextName,
        rank: nextRank,
        defaultRole: nextDefRole,
        systemRole: nextSysRole,
        isActive: nextActive,
        updatedAt: now,
      },
    };
  });

  // ── Phase 13: Retention Policies, Legal Holds & Safe Lifecycle Purge ──────
  fastify.get('/retention', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    return {
      policies: retentionManager.listPolicies(),
      holds: retentionManager.listHolds(false),
    };
  });

  fastify.put('/retention/:category', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const { category } = request.params as { category: string };
    const body = (request.body || {}) as { retentionDays?: number; legalHold?: boolean; notes?: string };
    try {
      const policy = retentionManager.updatePolicy(category, user, body);
      return { policy };
    } catch (err: any) {
      return reply.code(400).send({ error: err?.message || 'Unable to update retention policy' });
    }
  });

  fastify.post('/retention/holds', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const body = (request.body || {}) as { resourceType?: 'SESSION' | 'AAR' | 'USER' | 'BACKUP'; resourceId?: string; reason?: string };
    if (!body.resourceType || !body.resourceId || !body.reason) {
      return reply.code(400).send({ error: 'resourceType, resourceId, and reason required.' });
    }
    try {
      const hold = retentionManager.createHold(user, {
        resourceType: body.resourceType,
        resourceId: body.resourceId,
        reason: body.reason,
      });
      return { hold };
    } catch (err: any) {
      return reply.code(400).send({ error: err?.message || 'Failed creating hold' });
    }
  });

  fastify.post('/retention/holds/:holdId/release', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const { holdId } = request.params as { holdId: string };
    try {
      const hold = retentionManager.releaseHold(user, holdId);
      return { hold };
    } catch (err: any) {
      return reply.code(404).send({ error: err?.message || 'Hold not found' });
    }
  });

  fastify.post('/retention/preview', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply, { correlationId: (request as any).correlationId })) return;

    const body = (request.body || {}) as { category?: string; olderThanDays?: number };
    if (!body.category) {
      return reply.code(400).send({ error: 'category is required.' });
    }
    try {
      const preview = retentionManager.previewPurge(body.category, body.olderThanDays);
      return { preview };
    } catch (err: any) {
      return reply.code(400).send({ error: err?.message || 'Preview failed' });
    }
  });

  fastify.post('/retention/execute', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_BACKUPS', reply, { correlationId: (request as any).correlationId })) return;
    if (!adminActionRateLimiter.attempt(`purge:${user.id}`)) {
      return reply.code(429).send({ error: 'Retention purge rate limit exceeded.' });
    }

    const body = (request.body || {}) as {
      category?: string;
      olderThanDays?: number;
      confirmExecute?: boolean;
      confirmationPhrase?: string;
    };
    if (!body.category) {
      return reply.code(400).send({ error: 'category is required.' });
    }
    try {
      const result = retentionManager.executePurge(user, {
        category: body.category,
        olderThanDays: body.olderThanDays,
        confirmExecute: body.confirmExecute,
        confirmationPhrase: body.confirmationPhrase,
      });
      return { purge: result };
    } catch (err: any) {
      return reply.code(400).send({ error: err?.message || 'Purge execution failed' });
    }
  });

  /**
   * GET /api/admin/logs - Recent sanitized structured logs (ADMIN only)
   */
  fastify.get('/logs', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'VIEW_ADMIN_OPS', reply)) return;

    const query = request.query as { limit?: string };
    const limit = Math.min(250, Math.max(1, parseInt(query?.limit || '100', 10) || 100));
    return { logs: logger.getRecentLogs(limit) };
  });

  /**
   * GET /api/admin/backups - List database backups & retention status
   */
  fastify.get('/backups', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_BACKUPS', reply)) return;

    return {
      summary: backupManager.getStatusSummary(),
      backups: backupManager.listBackups(),
    };
  });

  /**
   * POST /api/admin/backups - Trigger a consistent SQLite backup with integrity verification
   */
  fastify.post('/backups', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_BACKUPS', reply)) return;

    if (!adminActionRateLimiter.attempt(`backup:${user.id}`)) {
      return reply.code(429).send({ error: 'Rate limit exceeded for administrative backup operations.' });
    }

    const body = (request.body || {}) as { notes?: string };
    try {
      const backup = await backupManager.createBackup(user.id, body.notes?.trim(), 'manual');
      return { backup };
    } catch (err) {
      logger.error('ADMIN', 'ADMIN_BACKUP_CREATE_FAILED', 'Administrator backup request failed', {
        details: toSafeErrorDetails(err),
      });
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Backup creation failed' });
    }
  });

  /**
   * POST /api/admin/backups/:filename/verify - Run SQLite integrity check on a selected backup
   */
  fastify.post('/backups/:filename/verify', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_BACKUPS', reply)) return;

    const { filename } = request.params as { filename: string };
    try {
      const verification = backupManager.verifyBackup(filename);
      auditService.record({
        actorUserId: user.id,
        actorRole: user.systemRole,
        action: 'BACKUP_VERIFIED',
        resourceType: 'BACKUP',
        resourceId: filename,
        result: verification.valid ? 'SUCCESS' : 'FAILURE',
        correlationId: (request as any).correlationId,
        classification: 'SYSTEM_SENSITIVE',
        details: { valid: verification.valid, integrityCheck: verification.integrityCheck },
      });
      if (!verification.valid && verification.error === 'Backup file does not exist') {
        return reply.code(404).send({ error: verification.error, verification });
      }
      return { verification };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid backup filename' });
    }
  });

  /**
   * POST /api/admin/backups/:filename/restore - Validate backup, create safety snapshot, and restore live DB
   */
  fastify.post('/backups/:filename/restore', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_BACKUPS', reply)) return;

    if (!adminActionRateLimiter.attempt(`restore:${user.id}`)) {
      return reply.code(429).send({ error: 'Rate limit exceeded for database restore operations.' });
    }

    const { filename } = request.params as { filename: string };
    const body = (request.body || {}) as { confirmRestore?: boolean };

    if (body.confirmRestore !== true) {
      return reply.code(400).send({
        error: 'Explicit restore confirmation required (confirmRestore: true) to prevent accidental data loss.',
      });
    }

    try {
      const result = await backupManager.restoreBackup(filename, user.id, { confirmRestore: true });
      return { restore: result };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Database restore failed';
      const status = message.includes('not exist') ? 404 : message.includes('verification failed') || message.includes('Invalid backup') ? 422 : 400;
      return reply.code(status).send({ error: message });
    }
  });

  /**
   * DELETE /api/admin/backups/:filename - Delete a backup file
   */
  fastify.delete('/backups/:filename', async (request, reply) => {
    const user = await requireAuth(request, reply);
    if (!user) return;
    if (!enforcePermission(user, 'MANAGE_BACKUPS', reply)) return;

    const { filename } = request.params as { filename: string };
    try {
      const deleted = backupManager.deleteBackup(filename, user.id);
      if (!deleted) {
        return reply.code(404).send({ error: 'Backup file not found' });
      }
      return { success: true, filename };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : 'Invalid backup filename' });
    }
  });
}
