/**
 * Phase 13: Data Classification, Auditability, Provenance & Retention Governance Types
 */

export type DataClassificationLevel =
  | 'PUBLIC'
  | 'INTERNAL'
  | 'RESTRICTED'
  | 'INSTRUCTOR_ONLY'
  | 'SYSTEM_SENSITIVE';

export interface DataClassificationEntry {
  assetKey: string;
  label: string;
  classification: DataClassificationLevel;
  storageLocation: string;
  authorizedRoles: string[];
  redactionPolicy: string;
  minimizationRationale: string;
}

export const DATA_CLASSIFICATION_CATALOG: readonly DataClassificationEntry[] = [
  {
    assetKey: 'USER_PROFILES',
    label: 'User Profile & Role Records',
    classification: 'INTERNAL',
    storageLocation: 'SQLite users (excludes password_hash & salt)',
    authorizedRoles: ['ADMIN', 'INSTRUCTOR', 'TRAINEE', 'OBSERVER'],
    redactionPolicy: 'password_hash and salt are strictly stripped on all API reads.',
    minimizationRationale: 'Stores only username, rank, displayName, functional role, and preferredLang; omits email, phone, and civil PII.',
  },
  {
    assetKey: 'TRAINING_RECORDS',
    label: 'Training Curriculums, Briefings & Reflections',
    classification: 'RESTRICTED',
    storageLocation: 'SQLite training_exercises, curriculums, trainee_reflections, objective_evaluations',
    authorizedRoles: ['INSTRUCTOR', 'WHITE_CELL_DIRECTOR', 'SELF_TRAINEE'],
    redactionPolicy: 'Trainees read only their own reflections and evaluations; instructors access cohort records.',
    minimizationRationale: 'Attributed strictly by internal userId and functional role rather than civilian personal identifiers.',
  },
  {
    assetKey: 'SCENARIO_CONFIGS',
    label: 'Scenario Library & Version Snapshots',
    classification: 'INTERNAL',
    storageLocation: 'SQLite custom_scenarios, scenario_versions',
    authorizedRoles: ['ADMIN', 'INSTRUCTOR', 'WHITE_CELL_DIRECTOR'],
    redactionPolicy: 'Trainees do not view raw authoring scripts/scheduled hidden triggers pre-exercise.',
    minimizationRationale: 'Deterministic operational geography, units, and doctrinally realistic comm topology parameters.',
  },
  {
    assetKey: 'GROUND_TRUTH_STATE',
    label: 'Authoritative Simulation Ground Truth & Scheduled Probes',
    classification: 'INSTRUCTOR_ONLY',
    storageLocation: 'SQLite sessions, session_snapshots, injects, sim_events',
    authorizedRoles: ['INSTRUCTOR', 'WHITE_CELL_DIRECTOR'],
    redactionPolicy: 'Strictly withheld from trainees, observers, and non-instructor administrators on live WS ticks and replay APIs.',
    minimizationRationale: 'Preserves cognitive uncertainty and objective fidelity during degraded communication drills.',
  },
  {
    assetKey: 'PARTICIPANT_BELIEF_STATES',
    label: 'Participant Track Beliefs & Decision Rationales',
    classification: 'RESTRICTED',
    storageLocation: 'SQLite decisions, diagnoses, probe_responses, session_snapshots',
    authorizedRoles: ['INSTRUCTOR', 'WHITE_CELL_DIRECTOR', 'OWN_PARTICIPANT'],
    redactionPolicy: 'Cross-participant decisions and beliefs are isolated cleanly per assigned tactical role.',
    minimizationRationale: 'Captures tactical rationale and confidence metrics solely for training feedback and AAR replay.',
  },
  {
    assetKey: 'COMM_RECORDS',
    label: 'Degraded Tactical Radio & PACE Traffic Logs',
    classification: 'RESTRICTED',
    storageLocation: 'SQLite messages',
    authorizedRoles: ['INSTRUCTOR', 'WHITE_CELL_DIRECTOR', 'SENDER_OR_RECIPIENT'],
    redactionPolicy: 'Pending/undelivered packets are hidden until deliveredTick <= currentTick; non-participants receive 403.',
    minimizationRationale: 'Retains functional exercise communications tied cleanly to sessionId and role.',
  },
  {
    assetKey: 'INSTRUCTOR_ANNOTATIONS',
    label: 'Directing Staff Debrief Annotations',
    classification: 'INSTRUCTOR_ONLY',
    storageLocation: 'SQLite instructor_annotations (separated from sim_events)',
    authorizedRoles: ['INSTRUCTOR', 'WHITE_CELL_DIRECTOR'],
    redactionPolicy: 'Stored separately from original simulation events so original telemetry stays unaltered; revisions audited.',
    minimizationRationale: 'Captures pedagogical assessment without modifying deterministic historical telemetry.',
  },
  {
    assetKey: 'AAR_REPORTS',
    label: 'After-Action Review Dossiers & Metric Provenance',
    classification: 'RESTRICTED',
    storageLocation: 'SQLite aar_reports, aar_provenance',
    authorizedRoles: ['INSTRUCTOR', 'WHITE_CELL_DIRECTOR', 'SESSION_PARTICIPANT_SCOPED', 'OBSERVER_SUMMARY_ONLY'],
    redactionPolicy: 'Trainees receive only own role dossier with groundTruthAtTick redacted; Observers receive session summary only.',
    minimizationRationale: 'Provides reproducible competency scoring tied to versioned scenario, curriculum, and calculation rules.',
  },
  {
    assetKey: 'AUDIT_LOGS',
    label: 'Hash-Chained Governance & Security Audit Ledger',
    classification: 'RESTRICTED',
    storageLocation: 'SQLite audit_logs (append-only hash chain)',
    authorizedRoles: ['ADMIN'],
    redactionPolicy: 'Authorized read/search/export for ADMIN only; PUT/PATCH/DELETE API mutation explicitly rejected.',
    minimizationRationale: 'Records stable actorId, role, action, result, correlationId, and sanitized safe metadata with zero secrets.',
  },
  {
    assetKey: 'AUTH_SECRETS',
    label: 'Password Salted Hashes & Revocable Bearer Token Digests',
    classification: 'SYSTEM_SENSITIVE',
    storageLocation: 'SQLite users(password_hash, salt), auth_tokens(token SHA-256 digest)',
    authorizedRoles: [],
    redactionPolicy: 'Never returned by any API endpoint, export file, or operational log entry (`[REDACTED]`).',
    minimizationRationale: 'Required exclusively by in-process scrypt/SHA-256 credential verification.',
  },
  {
    assetKey: 'SYSTEM_CONFIG',
    label: 'Air-Gap Runtime Configuration, Backups & Retention State',
    classification: 'SYSTEM_SENSITIVE',
    storageLocation: 'SQLite retention_policies, retention_holds, backup_history, local backup .db files',
    authorizedRoles: ['ADMIN'],
    redactionPolicy: 'Managed strictly by authenticated ADMIN with rate limits, path sanitization, and confirmation gates.',
    minimizationRationale: 'Operational governance metadata needed cleanly for backup integrity verification and retention control.',
  },
];

export type AuditResult = 'SUCCESS' | 'FAILURE';

export interface AuditLogEntry {
  id: string;
  seqNum: number;
  timestamp: string;
  actorUserId: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  sessionId: string | null;
  roomId: string | null;
  result: AuditResult;
  correlationId: string;
  classification: DataClassificationLevel;
  details: Record<string, unknown>;
  prevHash: string;
  recordHash: string;
}

export interface AuditIntegrityReport {
  valid: boolean;
  totalChecked: number;
  seqGapsDetected: number;
  brokenLinksDetected: number;
  modifiedRecordsDetected: number;
  headSeqNum: number;
  headHash: string;
  verifiedAt: string;
  threatModelNote: string;
  failures: Array<{
    seqNum: number;
    auditId: string;
    issue: 'SEQ_GAP' | 'BROKEN_PREV_HASH' | 'HASH_MISMATCH' | 'MISSING_HASH';
    detail: string;
  }>;
}

export interface RetentionPolicyRecord {
  category: string;
  retentionDays: number;
  legalHold: boolean;
  autoPurgeEnabled: boolean;
  notes: string | null;
  updatedBy: string | null;
  updatedAt: string;
}

export interface RetentionHoldRecord {
  id: string;
  resourceType: string;
  resourceId: string;
  reason: string;
  createdBy: string;
  createdAt: string;
  releasedAt: string | null;
}

export interface RetentionPreviewResult {
  category: string;
  retentionDays: number;
  cutoffTimestamp: string;
  totalCandidates: number;
  eligibleCount: number;
  blockedByHoldCount: number;
  legalHoldActive: boolean;
  requiresConfirmation: boolean;
  sampleEligibleIds: string[];
  notes: string;
}
