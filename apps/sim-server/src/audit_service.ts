import crypto from 'node:crypto';
import type {
  AuditIntegrityReport,
  AuditLogEntry,
  AuditResult,
  DataClassificationLevel,
} from '@ps26248/schema';
import { db, withSqliteRetry } from './db.js';
import { computeAuditRecordHash } from './audit_hash.js';
import { logger, sanitizeLogData } from './logger.js';

export interface RecordAuditInput {
  actorUserId?: string | null | undefined;
  actorRole?: string | null | undefined;
  action: string;
  resourceType?: string | null | undefined;
  resourceId?: string | null | undefined;
  sessionId?: string | null | undefined;
  roomId?: string | null | undefined;
  result?: AuditResult | undefined;
  correlationId?: string | null | undefined;
  classification?: DataClassificationLevel | undefined;
  details?: unknown;
  ipAddress?: string | null | undefined;
}

export interface AuditQueryOptions {
  eventId?: string | undefined;
  actor?: string | undefined;
  action?: string | undefined;
  resourceType?: string | undefined;
  resourceId?: string | undefined;
  sessionId?: string | undefined;
  roomId?: string | undefined;
  result?: AuditResult | undefined;
  from?: string | undefined;
  to?: string | undefined;
  page?: number | undefined;
  pageSize?: number | undefined;
}

function parseRow(row: any): AuditLogEntry {
  let details: Record<string, unknown> = {};
  try {
    details = row.details_json ? (sanitizeLogData(JSON.parse(row.details_json)) as Record<string, unknown>) : {};
  } catch {
    details = {};
  }
  return {
    id: row.id,
    seqNum: Number(row.seq_num),
    timestamp: row.created_at,
    actorUserId: row.user_id,
    actorRole: row.actor_role || 'SYSTEM',
    action: row.action,
    resourceType: row.resource_type || row.target_type || 'SYSTEM',
    resourceId: row.resource_id ?? row.target_id ?? null,
    sessionId: row.session_id ?? null,
    roomId: row.room_id ?? null,
    result: (row.result === 'FAILURE' ? 'FAILURE' : 'SUCCESS') as AuditResult,
    correlationId: row.correlation_id || `legacy-${row.id}`,
    classification: (row.classification || 'RESTRICTED') as DataClassificationLevel,
    details,
    prevHash: row.prev_hash || 'GENESIS',
    recordHash: row.record_hash || '',
  };
}

class AuditService {
  /**
   * Append a tamper-evident hash-chained audit record cleanly inside a serialized transaction.
   * Secrets/tokens/hashes in details are stripped unconditionally before persistence.
   */
  public record(input: RecordAuditInput): AuditLogEntry | null {
    try {
      const id = `audit-${crypto.randomUUID()}`;
      const timestamp = new Date().toISOString();
      const actorUserId = input.actorUserId || 'anonymous';
      const actorRole = input.actorRole || (actorUserId === 'anonymous' ? 'UNAUTHENTICATED' : 'SYSTEM');
      const resourceType = input.resourceType || null;
      const resourceId = input.resourceId || null;
      const sessionId = input.sessionId || (resourceType === 'SESSION' ? resourceId : null);
      const roomId = input.roomId || (resourceType === 'ROOM' ? resourceId : null);
      const result: AuditResult = input.result === 'FAILURE' ? 'FAILURE' : 'SUCCESS';
      const correlationId = input.correlationId || crypto.randomUUID();
      const classification: DataClassificationLevel = input.classification || 'RESTRICTED';

      const sanitized = input.details !== undefined ? sanitizeLogData(input.details) : {};
      const detailsJson = JSON.stringify(sanitized ?? {});

      return withSqliteRetry(() => {
        db.exec('BEGIN IMMEDIATE;');
        try {
          const head = db
            .prepare('SELECT seq_num, record_hash FROM audit_logs ORDER BY seq_num DESC LIMIT 1')
            .get() as { seq_num: number; record_hash: string } | undefined;

          const seqNum = (head?.seq_num || 0) + 1;
          const prevHash = head?.record_hash || 'GENESIS';
          const recordHash = computeAuditRecordHash({
            id,
            seqNum,
            timestamp,
            actorUserId,
            actorRole,
            action: input.action,
            resourceType,
            resourceId,
            sessionId,
            roomId,
            result,
            correlationId,
            classification,
            detailsJson,
            prevHash,
          });

          db.prepare(`
            INSERT INTO audit_logs (
              id, seq_num, user_id, actor_role, action, target_type, target_id,
              resource_type, resource_id, session_id, room_id, result, correlation_id,
              classification, details_json, ip_address, created_at, prev_hash, record_hash
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            id,
            seqNum,
            actorUserId,
            actorRole,
            input.action,
            resourceType,
            resourceId,
            resourceType,
            resourceId,
            sessionId,
            roomId,
            result,
            correlationId,
            classification,
            detailsJson,
            input.ipAddress || null,
            timestamp,
            prevHash,
            recordHash
          );
          db.exec('COMMIT;');

          return {
            id,
            seqNum,
            timestamp,
            actorUserId,
            actorRole,
            action: input.action,
            resourceType: resourceType || 'SYSTEM',
            resourceId,
            sessionId,
            roomId,
            result,
            correlationId,
            classification,
            details: (sanitized as Record<string, unknown>) || {},
            prevHash,
            recordHash,
          };
        } catch (inner) {
          try {
            db.exec('ROLLBACK;');
          } catch {}
          throw inner;
        }
      });
    } catch (err) {
      logger.error('DB', 'AUDIT_LOG_FAILED', 'Failed to persist hash-chained audit event', {
        details: { action: input.action, error: err instanceof Error ? err.message : String(err) },
      });
      return null;
    }
  }

  public query(opts: AuditQueryOptions = {}): {
    items: AuditLogEntry[];
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
  } {
    const pageSize = Math.min(100, Math.max(1, Number(opts.pageSize) || 25));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;

    const where: string[] = [];
    const params: any[] = [];

    if (opts.eventId?.trim()) {
      where.push('id LIKE ?');
      params.push(`%${opts.eventId.trim()}%`);
    }
    if (opts.actor?.trim()) {
      where.push('(user_id LIKE ? OR actor_role LIKE ?)');
      params.push(`%${opts.actor.trim()}%`, `%${opts.actor.trim()}%`);
    }
    if (opts.action?.trim()) {
      where.push('action LIKE ?');
      params.push(`%${opts.action.trim()}%`);
    }
    if (opts.resourceType?.trim()) {
      where.push('(resource_type = ? OR target_type = ?)');
      params.push(opts.resourceType.trim(), opts.resourceType.trim());
    }
    if (opts.resourceId?.trim()) {
      where.push('(resource_id LIKE ? OR target_id LIKE ?)');
      params.push(`%${opts.resourceId.trim()}%`, `%${opts.resourceId.trim()}%`);
    }
    if (opts.sessionId?.trim()) {
      where.push('session_id = ?');
      params.push(opts.sessionId.trim());
    }
    if (opts.roomId?.trim()) {
      where.push('room_id = ?');
      params.push(opts.roomId.trim());
    }
    if (opts.result === 'SUCCESS' || opts.result === 'FAILURE') {
      where.push('result = ?');
      params.push(opts.result);
    }
    if (opts.from?.trim()) {
      where.push('created_at >= ?');
      params.push(opts.from.trim());
    }
    if (opts.to?.trim()) {
      where.push('created_at <= ?');
      params.push(opts.to.trim());
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const totalRow = db.prepare(`SELECT COUNT(*) as c FROM audit_logs ${whereSql}`).get(...params) as { c: number };
    const total = Number(totalRow?.c || 0);

    const rows = db
      .prepare(`SELECT * FROM audit_logs ${whereSql} ORDER BY seq_num DESC, created_at DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as any[];

    return {
      items: rows.map(parseRow),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  public getByIdWithRelated(id: string): { event: AuditLogEntry; relatedEvents: AuditLogEntry[] } | null {
    const row = db.prepare('SELECT * FROM audit_logs WHERE id = ?').get(id) as any;
    if (!row) return null;
    const event = parseRow(row);

    const relatedRows = db
      .prepare(`
        SELECT * FROM audit_logs
        WHERE id != ?
          AND (
            correlation_id = ?
            OR (session_id IS NOT NULL AND session_id = ?)
            OR (resource_id IS NOT NULL AND resource_id = ?)
          )
        ORDER BY seq_num DESC
        LIMIT 25
      `)
      .all(event.id, event.correlationId, event.sessionId, event.resourceId) as any[];

    return {
      event,
      relatedEvents: relatedRows.map(parseRow),
    };
  }

  /**
   * Cryptographically verify monotonic sequence numbers, prev_hash links, and per-row SHA-256 digests.
   * Optionally cross-check against an external last-known anchor (seq & hash) to catch tail truncation.
   */
  public verifyChain(anchor?: { expectedHeadSeq?: number | undefined; expectedHeadHash?: string | undefined }): AuditIntegrityReport {
    const rows = db
      .prepare('SELECT * FROM audit_logs ORDER BY seq_num ASC, created_at ASC')
      .all() as any[];

    let seqGapsDetected = 0;
    let brokenLinksDetected = 0;
    let modifiedRecordsDetected = 0;
    const failures: AuditIntegrityReport['failures'] = [];

    let expectedSeq = 1;
    let expectedPrevHash = 'GENESIS';
    let lastHash = 'GENESIS';
    let lastSeq = 0;

    for (const r of rows) {
      const seqNum = Number(r.seq_num);
      const id = String(r.id);

      if (!r.record_hash || !r.prev_hash || !Number.isFinite(seqNum)) {
        modifiedRecordsDetected++;
        failures.push({ seqNum: seqNum || 0, auditId: id, issue: 'MISSING_HASH', detail: 'Missing sequence or integrity hash fields.' });
        expectedSeq++;
        continue;
      }

      if (seqNum !== expectedSeq) {
        seqGapsDetected++;
        failures.push({
          seqNum,
          auditId: id,
          issue: 'SEQ_GAP',
          detail: `Expected seq_num=${expectedSeq} but found seq_num=${seqNum} (missing or reordered record).`,
        });
      }

      if (r.prev_hash !== expectedPrevHash) {
        brokenLinksDetected++;
        failures.push({
          seqNum,
          auditId: id,
          issue: 'BROKEN_PREV_HASH',
          detail: `prev_hash mismatch at seq_num=${seqNum}; ledger continuity broken.`,
        });
      }

      const recomputed = computeAuditRecordHash({
        id,
        seqNum,
        timestamp: r.created_at,
        actorUserId: r.user_id,
        actorRole: r.actor_role || 'SYSTEM',
        action: r.action,
        resourceType: r.resource_type ?? r.target_type ?? null,
        resourceId: r.resource_id ?? r.target_id ?? null,
        sessionId: r.session_id ?? null,
        roomId: r.room_id ?? null,
        result: r.result || 'SUCCESS',
        correlationId: r.correlation_id || `legacy-${id}`,
        classification: r.classification || 'RESTRICTED',
        detailsJson: r.details_json || '{}',
        prevHash: r.prev_hash,
      });

      if (recomputed !== r.record_hash) {
        modifiedRecordsDetected++;
        failures.push({
          seqNum,
          auditId: id,
          issue: 'HASH_MISMATCH',
          detail: `Stored SHA-256 record_hash differs from canonical content hash at seq_num=${seqNum}.`,
        });
      }

      expectedSeq = seqNum + 1;
      expectedPrevHash = r.record_hash;
      lastHash = r.record_hash;
      lastSeq = seqNum;
    }

    if (anchor?.expectedHeadSeq && lastSeq < anchor.expectedHeadSeq) {
      seqGapsDetected++;
      failures.push({
        seqNum: lastSeq,
        auditId: 'HEAD_ANCHOR',
        issue: 'SEQ_GAP',
        detail: `Ledger head seq=${lastSeq} is behind external anchor expectedHeadSeq=${anchor.expectedHeadSeq} (possible tail truncation).`,
      });
    }
    if (anchor?.expectedHeadHash && anchor.expectedHeadSeq === lastSeq && lastHash !== anchor.expectedHeadHash) {
      brokenLinksDetected++;
      failures.push({
        seqNum: lastSeq,
        auditId: 'HEAD_ANCHOR',
        issue: 'BROKEN_PREV_HASH',
        detail: `Ledger head hash mismatches external anchor expectedHeadHash at seq=${lastSeq}.`,
      });
    }

    return {
      valid: failures.length === 0,
      totalChecked: rows.length,
      seqGapsDetected,
      brokenLinksDetected,
      modifiedRecordsDetected,
      headSeqNum: lastSeq,
      headHash: lastHash,
      verifiedAt: new Date().toISOString(),
      threatModelNote:
        'Hash chaining inside local SQLite detects missing interior rows, reordering, and field tampering cleanly; external export digest comparison is required to detect full-database rollback or tail truncation by a privileged OS/DB administrator.',
      failures: failures.slice(0, 50),
    };
  }

  public getGovernanceSummary() {
    const since24h = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const failedAccess24h = (
      db
        .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE result = 'FAILURE' AND created_at >= ?")
        .get(since24h) as { c: number }
    ).c;
    const permissionChanges = (
      db
        .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE action IN ('USER_CREATED', 'USER_PROFILE_CORRECTED', 'ROLE_ASSIGNED', 'TOKENS_REVOKED_ALL')")
        .get() as { c: number }
    ).c;
    const exportActivity = (
      db
        .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE action LIKE '%_EXPORTED'")
        .get() as { c: number }
    ).c;

    const integrity = this.verifyChain();
    return {
      totalAuditRecords: integrity.totalChecked,
      integrityValid: integrity.valid,
      headSeqNum: integrity.headSeqNum,
      headHash: integrity.headHash,
      failedAccessAttempts24h: failedAccess24h,
      permissionChangesCount: permissionChanges,
      exportActivityCount: exportActivity,
    };
  }

  /**
   * Build an integrity-verifiable JSON export envelope of audit events (bounded max 5000 per pull).
   */
  public buildExportBundle(opts: AuditQueryOptions, exportedBy: string) {
    const queryRes = this.query({ ...opts, page: 1, pageSize: Math.min(5000, opts.pageSize || 1000) });
    const verification = this.verifyChain();
    const exportedAt = new Date().toISOString();
    const payload = {
      exportVersion: 'ps26248-audit-export-v1.0',
      classification: 'RESTRICTED // DSSC AUDIT LEDGER EXPORT',
      exportedAt,
      exportedBy,
      recordCount: queryRes.items.length,
      chainVerificationAtExport: verification,
      records: queryRes.items,
    };
    const exportDigestSha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(payload.records))
      .digest('hex');

    return {
      ...payload,
      exportDigestSha256,
    };
  }

  /**
   * Verify a previously exported audit JSON bundle independently of live DB rows.
   */
  public verifyExportBundle(bundle: { records?: any[]; exportDigestSha256?: string }) {
    const records = Array.isArray(bundle?.records) ? bundle.records : [];
    const computedDigest = crypto.createHash('sha256').update(JSON.stringify(records)).digest('hex');
    const bundleDigestMatched =
      typeof bundle?.exportDigestSha256 === 'string' && bundle.exportDigestSha256 === computedDigest;

    // Records in exports are sorted seqNum DESC (newest first) or ASC; normalize ascending for chain check
    const sorted = [...records].sort((a, b) => Number(a.seqNum) - Number(b.seqNum));
    const perRecordErrors: Array<{ seqNum: number; auditId: string; reason: string }> = [];

    for (let i = 0; i < sorted.length; i++) {
      const rec = sorted[i];
      const recomputed = computeAuditRecordHash({
        id: rec.id,
        seqNum: Number(rec.seqNum),
        timestamp: rec.timestamp,
        actorUserId: rec.actorUserId,
        actorRole: rec.actorRole,
        action: rec.action,
        resourceType: rec.resourceType ?? null,
        resourceId: rec.resourceId ?? null,
        sessionId: rec.sessionId ?? null,
        roomId: rec.roomId ?? null,
        result: rec.result,
        correlationId: rec.correlationId,
        classification: rec.classification,
        detailsJson: JSON.stringify(rec.details ?? {}),
        prevHash: rec.prevHash,
      });
      if (recomputed !== rec.recordHash) {
        perRecordErrors.push({ seqNum: Number(rec.seqNum), auditId: rec.id, reason: 'Record hash mismatch' });
      }
      if (i > 0 && Number(rec.seqNum) === Number(sorted[i - 1].seqNum) + 1 && rec.prevHash !== sorted[i - 1].recordHash) {
        perRecordErrors.push({ seqNum: Number(rec.seqNum), auditId: rec.id, reason: 'Chained prevHash mismatch' });
      }
    }

    return {
      valid: bundleDigestMatched && perRecordErrors.length === 0,
      bundleDigestMatched,
      expectedDigest: bundle?.exportDigestSha256 || null,
      computedDigest,
      recordsChecked: sorted.length,
      errors: perRecordErrors,
    };
  }
}

export const auditService = new AuditService();
