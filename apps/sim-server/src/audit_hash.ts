import crypto from 'node:crypto';
import type { DataClassificationLevel } from '@ps26248/schema';

export interface CanonicalAuditFields {
  id: string;
  seqNum: number;
  timestamp: string;
  actorUserId: string;
  actorRole: string;
  action: string;
  resourceType: string | null;
  resourceId: string | null;
  sessionId: string | null;
  roomId: string | null;
  result: string;
  correlationId: string;
  classification: DataClassificationLevel | string;
  detailsJson: string;
  prevHash: string;
}

/**
 * Deterministic SHA-256 record hash linking each audit entry cleanly to its predecessor.
 */
export function computeAuditRecordHash(fields: CanonicalAuditFields): string {
  const canonical = JSON.stringify([
    fields.seqNum,
    fields.id,
    fields.timestamp,
    fields.actorUserId,
    fields.actorRole,
    fields.action,
    fields.resourceType ?? '',
    fields.resourceId ?? '',
    fields.sessionId ?? '',
    fields.roomId ?? '',
    fields.result,
    fields.correlationId,
    fields.classification,
    fields.detailsJson,
    fields.prevHash,
  ]);
  return crypto.createHash('sha256').update(canonical).digest('hex');
}
