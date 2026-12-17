import crypto from 'node:crypto';
import type {
  RetentionHoldRecord,
  RetentionPolicyRecord,
  RetentionPreviewResult,
} from '@ps26248/schema';
import { db, withSqliteRetry } from './db.js';
import { auditService } from './audit_service.js';
import { backupManager } from './backup_manager.js';
import type { AuthUser } from './auth/permissions.js';

export const RETENTION_CONFIRM_PHRASE = 'CONFIRM RETENTION PURGE';

function mapPolicyRow(r: any): RetentionPolicyRecord {
  return {
    category: r.category,
    retentionDays: Number(r.retention_days),
    legalHold: Boolean(r.legal_hold),
    autoPurgeEnabled: Boolean(r.auto_purge_enabled),
    notes: r.notes || null,
    updatedBy: r.updated_by || null,
    updatedAt: r.updated_at,
  };
}

function mapHoldRow(r: any): RetentionHoldRecord {
  return {
    id: r.id,
    resourceType: r.resource_type,
    resourceId: r.resource_id,
    reason: r.reason,
    createdBy: r.created_by,
    createdAt: r.created_at,
    releasedAt: r.released_at || null,
  };
}

class RetentionManager {
  public listPolicies(): RetentionPolicyRecord[] {
    const rows = db.prepare('SELECT * FROM retention_policies ORDER BY category ASC').all() as any[];
    return rows.map(mapPolicyRow);
  }

  public getPolicy(category: string): RetentionPolicyRecord | null {
    const row = db.prepare('SELECT * FROM retention_policies WHERE category = ?').get(category) as any;
    return row ? mapPolicyRow(row) : null;
  }

  public updatePolicy(
    category: string,
    actor: AuthUser,
    updates: { retentionDays?: number; legalHold?: boolean; notes?: string }
  ): RetentionPolicyRecord {
    const existing = this.getPolicy(category);
    if (!existing) {
      throw new Error(`Unknown retention policy category: ${category}`);
    }

    const nextDays = updates.retentionDays !== undefined ? Number(updates.retentionDays) : existing.retentionDays;
    if (!Number.isFinite(nextDays) || nextDays < 1 || nextDays > 36500) {
      throw new Error('retentionDays must be between 1 and 36500 days.');
    }
    if (category === 'audit_logs' && nextDays < 365) {
      throw new Error('Audit trail minimum institutional retention floor is 365 days.');
    }

    const nextHold =
      category === 'audit_logs' && updates.legalHold === false
        ? (() => {
            throw new Error('Legal/institutional audit hold cannot be disabled via policy edits.');
          })()
        : updates.legalHold !== undefined
          ? updates.legalHold
          : existing.legalHold;

    const now = new Date().toISOString();
    const notes = updates.notes !== undefined ? String(updates.notes).slice(0, 500) : existing.notes;

    db.prepare(`
      UPDATE retention_policies
      SET retention_days = ?, legal_hold = ?, notes = ?, updated_by = ?, updated_at = ?
      WHERE category = ?
    `).run(Math.round(nextDays), nextHold ? 1 : 0, notes, actor.id, now, category);

    auditService.record({
      actorUserId: actor.id,
      actorRole: actor.systemRole,
      action: 'RETENTION_POLICY_UPDATED',
      resourceType: 'RETENTION_POLICY',
      resourceId: category,
      result: 'SUCCESS',
      classification: 'SYSTEM_SENSITIVE',
      details: { previousDays: existing.retentionDays, nextDays: Math.round(nextDays), legalHold: nextHold },
    });

    return this.getPolicy(category)!;
  }

  public listHolds(activeOnly = false): RetentionHoldRecord[] {
    const sql = activeOnly
      ? 'SELECT * FROM retention_holds WHERE released_at IS NULL ORDER BY created_at DESC'
      : 'SELECT * FROM retention_holds ORDER BY created_at DESC LIMIT 100';
    return (db.prepare(sql).all() as any[]).map(mapHoldRow);
  }

  public createHold(
    actor: AuthUser,
    input: { resourceType: 'SESSION' | 'AAR' | 'USER' | 'BACKUP'; resourceId: string; reason: string }
  ): RetentionHoldRecord {
    if (!input.resourceId?.trim() || !input.reason?.trim()) {
      throw new Error('resourceId and reason are required to create a legal/audit hold.');
    }
    const id = `hold-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO retention_holds (id, resource_type, resource_id, reason, created_by, created_at, released_at)
      VALUES (?, ?, ?, ?, ?, ?, NULL)
    `).run(id, input.resourceType, input.resourceId.trim(), input.reason.trim().slice(0, 400), actor.id, now);

    auditService.record({
      actorUserId: actor.id,
      actorRole: actor.systemRole,
      action: 'RETENTION_HOLD_CREATED',
      resourceType: input.resourceType,
      resourceId: input.resourceId.trim(),
      sessionId: input.resourceType === 'SESSION' ? input.resourceId.trim() : null,
      result: 'SUCCESS',
      classification: 'SYSTEM_SENSITIVE',
      details: { holdId: id, reason: input.reason.trim() },
    });

    return mapHoldRow(db.prepare('SELECT * FROM retention_holds WHERE id = ?').get(id));
  }

  public releaseHold(actor: AuthUser, holdId: string): RetentionHoldRecord {
    const row = db.prepare('SELECT * FROM retention_holds WHERE id = ?').get(holdId) as any;
    if (!row) throw new Error('Retention hold not found');
    const now = new Date().toISOString();
    db.prepare('UPDATE retention_holds SET released_at = ? WHERE id = ?').run(now, holdId);

    auditService.record({
      actorUserId: actor.id,
      actorRole: actor.systemRole,
      action: 'RETENTION_HOLD_RELEASED',
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      result: 'SUCCESS',
      classification: 'SYSTEM_SENSITIVE',
      details: { holdId },
    });

    return mapHoldRow(db.prepare('SELECT * FROM retention_holds WHERE id = ?').get(holdId));
  }

  private getActiveHoldSet(resourceType: string): Set<string> {
    const rows = db
      .prepare('SELECT resource_id FROM retention_holds WHERE resource_type = ? AND released_at IS NULL')
      .all(resourceType) as Array<{ resource_id: string }>;
    return new Set(rows.map((r) => r.resource_id));
  }

  /**
   * Non-destructive dry-run preview of records eligible for retention cleanup cleanly respecting legal holds.
   */
  public previewPurge(category: string, overrideDays?: number): RetentionPreviewResult {
    const policy = this.getPolicy(category);
    if (!policy) {
      throw new Error(`Unknown retention category: ${category}`);
    }
    const effectiveDays = overrideDays !== undefined ? Math.max(0, Number(overrideDays)) : policy.retentionDays;
    const cutoffIso = new Date(Date.now() - effectiveDays * 86400 * 1000).toISOString();

    if (category === 'audit_logs') {
      const total = (db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c;
      const oldCount = (db.prepare('SELECT COUNT(*) as c FROM audit_logs WHERE created_at < ?').get(cutoffIso) as { c: number }).c;
      return {
        category,
        retentionDays: effectiveDays,
        cutoffTimestamp: cutoffIso,
        totalCandidates: oldCount,
        eligibleCount: policy.legalHold ? 0 : oldCount,
        blockedByHoldCount: policy.legalHold ? total : 0,
        legalHoldActive: policy.legalHold,
        requiresConfirmation: true,
        sampleEligibleIds: [],
        notes: policy.legalHold
          ? 'Destructive deletion of audit_logs is locked unconditionally while institutional audit legal hold is active.'
          : 'Audit retention evaluation completed.',
      };
    }

    if (category === 'completed_sessions') {
      const heldSessions = this.getActiveHoldSet('SESSION');
      const heldAars = this.getActiveHoldSet('AAR');
      const candidates = db
        .prepare("SELECT id FROM sessions WHERE status = 'COMPLETED' AND COALESCE(ended_at, created_at) < ?")
        .all(cutoffIso) as Array<{ id: string }>;
      const eligible: string[] = [];
      let blocked = 0;
      for (const c of candidates) {
        if (heldSessions.has(c.id) || heldAars.has(`aar-${c.id}`)) {
          blocked++;
        } else {
          eligible.push(c.id);
        }
      }
      return {
        category,
        retentionDays: effectiveDays,
        cutoffTimestamp: cutoffIso,
        totalCandidates: candidates.length,
        eligibleCount: policy.legalHold ? 0 : eligible.length,
        blockedByHoldCount: policy.legalHold ? candidates.length : blocked,
        legalHoldActive: policy.legalHold,
        requiresConfirmation: true,
        sampleEligibleIds: eligible.slice(0, 25),
        notes: 'Skips any active sessions (CREATED/RUNNING/PAUSED) and any SESSION/AAR under an active retention hold.',
      };
    }

    if (category === 'sim_events' || category === 'session_snapshots' || category === 'aar_reports') {
      const heldSessions = this.getActiveHoldSet('SESSION');
      const heldAars = this.getActiveHoldSet('AAR');
      const rows = db
        .prepare("SELECT id FROM sessions WHERE status = 'COMPLETED' AND COALESCE(ended_at, created_at) < ?")
        .all(cutoffIso) as Array<{ id: string }>;
      const table = category === 'sim_events' ? 'sim_events' : category === 'session_snapshots' ? 'session_snapshots' : 'aar_reports';
      let totalCand = 0;
      let eligibleTotal = 0;
      let blockedTotal = 0;
      const sampleIds: string[] = [];
      for (const s of rows) {
        const cnt = (db.prepare(`SELECT COUNT(*) as c FROM ${table} WHERE session_id = ?`).get(s.id) as { c: number }).c;
        totalCand += cnt;
        if (cnt > 0) {
          if (heldSessions.has(s.id) || heldAars.has(`aar-${s.id}`)) {
            blockedTotal += cnt;
          } else {
            eligibleTotal += cnt;
            if (sampleIds.length < 25) sampleIds.push(s.id);
          }
        }
      }
      return {
        category,
        retentionDays: effectiveDays,
        cutoffTimestamp: cutoffIso,
        totalCandidates: totalCand,
        eligibleCount: policy.legalHold ? 0 : eligibleTotal,
        blockedByHoldCount: policy.legalHold ? totalCand : blockedTotal,
        legalHoldActive: policy.legalHold,
        requiresConfirmation: true,
        sampleEligibleIds: sampleIds,
        notes: `Evaluates persisted ${table} belonging exclusively to completed, unheld exercises older than ${effectiveDays} days.`,
      };
    }

    if (category === 'inactive_users') {
      const heldUsers = this.getActiveHoldSet('USER');
      const rows = db
        .prepare("SELECT id FROM users WHERE COALESCE(is_active, 1) = 0 AND COALESCE(updated_at, created_at) < ?")
        .all(cutoffIso) as Array<{ id: string }>;
      return {
        category,
        retentionDays: effectiveDays,
        cutoffTimestamp: cutoffIso,
        totalCandidates: rows.length,
        eligibleCount: 0,
        blockedByHoldCount: rows.length + heldUsers.size,
        legalHoldActive: true,
        requiresConfirmation: true,
        sampleEligibleIds: [],
        notes: 'Deactivated accounts retain permanent internal userId attribution to preserve audit_logs and historical AAR referential integrity.',
      };
    }

    if (category === 'backups') {
      const heldBackups = this.getActiveHoldSet('BACKUP');
      const items = backupManager.listBackups().filter((b) => b.createdAt < cutoffIso);
      const eligible = items.filter((b) => !heldBackups.has(b.filename));
      // Always retain at least 1 newest verified backup regardless of age
      const safeEligible = eligible.length > 1 ? eligible.slice(1) : [];
      return {
        category,
        retentionDays: effectiveDays,
        cutoffTimestamp: cutoffIso,
        totalCandidates: items.length,
        eligibleCount: policy.legalHold ? 0 : safeEligible.length,
        blockedByHoldCount: policy.legalHold ? items.length : items.length - safeEligible.length,
        legalHoldActive: policy.legalHold,
        requiresConfirmation: true,
        sampleEligibleIds: safeEligible.slice(0, 25).map((b) => b.filename),
        notes: 'Retains at least one recovery snapshot plus any backup file protected by an active BACKUP hold.',
      };
    }

    throw new Error(`Unsupported retention category: ${category}`);
  }

  /**
   * Execute an explicitly confirmed, auditable cleanup while respecting legal/audit holds and FK integrity.
   */
  public executePurge(
    actor: AuthUser,
    opts: {
      category: string;
      olderThanDays?: number | undefined;
      confirmExecute?: boolean | undefined;
      confirmationPhrase?: string | undefined;
    }
  ): { category: string; purgedCount: number; blockedByHoldCount: number; samplePurgedIds: string[] } {
    if (opts.confirmExecute !== true || opts.confirmationPhrase !== RETENTION_CONFIRM_PHRASE) {
      auditService.record({
        actorUserId: actor.id,
        actorRole: actor.systemRole,
        action: 'RETENTION_PURGE_REJECTED',
        resourceType: 'RETENTION_POLICY',
        resourceId: opts.category,
        result: 'FAILURE',
        classification: 'SYSTEM_SENSITIVE',
        details: { reason: 'MISSING_EXPLICIT_CONFIRMATION' },
      });
      throw new Error(`Explicit confirmation required: pass confirmExecute: true and confirmationPhrase: "${RETENTION_CONFIRM_PHRASE}".`);
    }

    const preview = this.previewPurge(opts.category, opts.olderThanDays);
    if (opts.category === 'audit_logs' || preview.legalHoldActive) {
      auditService.record({
        actorUserId: actor.id,
        actorRole: actor.systemRole,
        action: 'RETENTION_PURGE_BLOCKED',
        resourceType: 'RETENTION_POLICY',
        resourceId: opts.category,
        result: 'FAILURE',
        classification: 'SYSTEM_SENSITIVE',
        details: { reason: 'LEGAL_OR_AUDIT_HOLD_ACTIVE', category: opts.category },
      });
      throw new Error(`Retention purge blocked cleanly: legal/audit hold prohibits deleting ${opts.category}.`);
    }

    let purgedCount = 0;
    const purgedIds: string[] = [];

    if (opts.category === 'completed_sessions') {
      const targetIds = preview.sampleEligibleIds;
      // Compute full eligible set for large volumes
      const policy = this.getPolicy('completed_sessions')!;
      const days = opts.olderThanDays !== undefined ? Math.max(0, Number(opts.olderThanDays)) : policy.retentionDays;
      const cutoffIso = new Date(Date.now() - days * 86400 * 1000).toISOString();
      const heldSessions = this.getActiveHoldSet('SESSION');
      const heldAars = this.getActiveHoldSet('AAR');
      const rows = db
        .prepare("SELECT id FROM sessions WHERE status = 'COMPLETED' AND COALESCE(ended_at, created_at) < ?")
        .all(cutoffIso) as Array<{ id: string }>;
      const toDelete = rows.map((r) => r.id).filter((id) => !heldSessions.has(id) && !heldAars.has(`aar-${id}`));

      withSqliteRetry(() => {
        db.exec('BEGIN IMMEDIATE;');
        try {
          for (const sid of toDelete) {
            db.prepare('UPDATE rooms SET session_id = NULL WHERE session_id = ?').run(sid);
            for (const tbl of [
              'aar_provenance',
              'idempotency_records',
              'objective_evaluations',
              'training_attempts',
            ]) {
              db.prepare(`DELETE FROM ${tbl} WHERE session_id = ?`).run(sid);
            }
            db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
            purgedCount++;
            if (purgedIds.length < 25) purgedIds.push(sid);
          }
          db.exec('COMMIT;');
        } catch (err) {
          try {
            db.exec('ROLLBACK;');
          } catch {}
          throw err;
        }
      });
      void targetIds;
    } else if (opts.category === 'session_snapshots' || opts.category === 'aar_reports') {
      const heldSessions = this.getActiveHoldSet('SESSION');
      const heldAars = this.getActiveHoldSet('AAR');
      const rows = db
        .prepare("SELECT id FROM sessions WHERE status = 'COMPLETED' AND COALESCE(ended_at, created_at) < ?")
        .all(preview.cutoffTimestamp) as Array<{ id: string }>;
      const tbl = opts.category;
      withSqliteRetry(() => {
        db.exec('BEGIN IMMEDIATE;');
        try {
          for (const { id: sid } of rows) {
            if (heldSessions.has(sid) || heldAars.has(`aar-${sid}`)) continue;
            const res = db.prepare(`DELETE FROM ${tbl} WHERE session_id = ?`).run(sid) as { changes?: number };
            if (res?.changes) {
              purgedCount += Number(res.changes);
              if (purgedIds.length < 25) purgedIds.push(sid);
            }
          }
          db.exec('COMMIT;');
        } catch (err) {
          try {
            db.exec('ROLLBACK;');
          } catch {}
          throw err;
        }
      });
    } else if (opts.category === 'sim_events') {
      // Preserve AAR & snapshots while purging raw high-volume telemetry only cleanly if older than policy
      const heldSessions = this.getActiveHoldSet('SESSION');
      const rows = db
        .prepare("SELECT id FROM sessions WHERE status = 'COMPLETED' AND COALESCE(ended_at, created_at) < ?")
        .all(preview.cutoffTimestamp) as Array<{ id: string }>;
      withSqliteRetry(() => {
        db.exec('BEGIN IMMEDIATE;');
        try {
          for (const { id: sid } of rows) {
            if (heldSessions.has(sid)) continue;
            const res = db.prepare('DELETE FROM sim_events WHERE session_id = ?').run(sid) as { changes?: number };
            if (res?.changes) {
              purgedCount += Number(res.changes);
              if (purgedIds.length < 25) purgedIds.push(sid);
            }
          }
          db.exec('COMMIT;');
        } catch (err) {
          try {
            db.exec('ROLLBACK;');
          } catch {}
          throw err;
        }
      });
    } else if (opts.category === 'backups') {
      for (const fname of preview.sampleEligibleIds) {
        if (backupManager.deleteBackup(fname, actor.id)) {
          purgedCount++;
          purgedIds.push(fname);
        }
      }
    }

    auditService.record({
      actorUserId: actor.id,
      actorRole: actor.systemRole,
      action: 'RETENTION_PURGE_EXECUTED',
      resourceType: 'RETENTION_POLICY',
      resourceId: opts.category,
      result: 'SUCCESS',
      classification: 'SYSTEM_SENSITIVE',
      details: {
        category: opts.category,
        cutoffTimestamp: preview.cutoffTimestamp,
        purgedCount,
        blockedByHoldCount: preview.blockedByHoldCount,
        samplePurgedIds: purgedIds,
      },
    });

    return {
      category: opts.category,
      purgedCount,
      blockedByHoldCount: preview.blockedByHoldCount,
      samplePurgedIds: purgedIds,
    };
  }
}

export const retentionManager = new RetentionManager();
