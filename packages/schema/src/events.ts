import { z } from 'zod';
import { SimEventTypeSchema, SimStatusSchema, SimSpeedSchema } from './enums.js';

// ─── Simulation Event ─────────────────────────────────────────────────────────
export const SimEventSchema = z.object({
  eventId: z.string().uuid(),
  type: SimEventTypeSchema,
  tick: z.number().int().nonnegative(),
  realTimestamp: z.string().datetime(),
  roomId: z.string().uuid(),
  actorId: z.string().optional(), // userId or entityId
  targetId: z.string().optional(),
  payload: z.record(z.unknown()),
  isReplay: z.boolean().default(false),
});
export type SimEvent = z.infer<typeof SimEventSchema>;

// ─── Snapshot ─────────────────────────────────────────────────────────────────
export const SnapshotSchema = z.object({
  snapshotId: z.string().uuid(),
  roomId: z.string().uuid(),
  tick: z.number().int().nonnegative(),
  takenAt: z.string().datetime(),
  seed: z.string(),
  worldState: z.record(z.unknown()),
  label: z.string().optional(),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;

// ─── Exercise Room ────────────────────────────────────────────────────────────
export const ExerciseRoomSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(200),
  joinCode: z.string().length(6),
  instructorId: z.string().uuid(),
  scenarioId: z.string().uuid(),
  status: SimStatusSchema,
  currentTick: z.number().int().nonnegative().default(0),
  speed: SimSpeedSchema.default('1'),
  seed: z.string(),
  maxTrainees: z.number().int().positive().max(12).default(12),
  createdAt: z.string().datetime(),
  startedAt: z.string().datetime().optional(),
  endedAt: z.string().datetime().optional(),
  settings: z.object({
    allowObservers: z.boolean().default(true),
    aiEnabled: z.boolean().default(false),
    chatEnabled: z.boolean().default(false), // always false - chat travels via sim
  }),
});
export type ExerciseRoom = z.infer<typeof ExerciseRoomSchema>;

// ─── Exercise Player ──────────────────────────────────────────────────────────
export const ExercisePlayerSchema = z.object({
  id: z.string().uuid(),
  roomId: z.string().uuid(),
  userId: z.string().uuid(),
  entityId: z.string().optional(), // assigned entity
  joinedAt: z.string().datetime(),
  disconnectedAt: z.string().datetime().optional(),
  isConnected: z.boolean().default(false),
  isObserver: z.boolean().default(false),
});
export type ExercisePlayer = z.infer<typeof ExercisePlayerSchema>;

// ─── Instructor Annotation ────────────────────────────────────────────────────
export const InstructorAnnotationSchema = z.object({
  annotationId: z.string().uuid(),
  instructorId: z.string().uuid(),
  roomId: z.string().uuid(),
  tick: z.number().int().nonnegative(),
  realTimestamp: z.string().datetime(),
  targetType: z.enum(['DECISION', 'PLAYER', 'EVENT', 'INJECT', 'GENERAL']),
  targetId: z.string().optional(),
  text: z.string().max(2000),
  isPrivate: z.boolean().default(false),
});
export type InstructorAnnotation = z.infer<typeof InstructorAnnotationSchema>;

// ─── AAR Report ───────────────────────────────────────────────────────────────
export const AARScoreSchema = z.object({
  playerId: z.string().uuid(),
  processScore: z.number().min(0).max(1),
  outcomeScore: z.number().min(0).max(1),
  saScore: z.number().min(0).max(1),
  diagnosisScore: z.number().min(0).max(1),
  teamSharedSAScore: z.number().min(0).max(1).optional(),
  processOutcome: z.enum([
    'GOOD_PROCESS_GOOD_OUTCOME',
    'GOOD_PROCESS_BAD_OUTCOME',
    'BAD_PROCESS_GOOD_OUTCOME',
    'BAD_PROCESS_BAD_OUTCOME',
  ]),
  note: z.literal('Instructor-adjustable training heuristic'),
});
export type AARScore = z.infer<typeof AARScoreSchema>;

export const AARReportSchema = z.object({
  reportId: z.string().uuid(),
  roomId: z.string().uuid(),
  generatedAt: z.string().datetime(),
  generatedBy: z.string().uuid(),
  scenarioName: z.string(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime(),
  totalTicks: z.number().int().nonnegative(),
  playerScores: z.array(AARScoreSchema),
  teamSummary: z.string(),
  keyDecisions: z.array(z.string().uuid()),
  keyInjects: z.array(z.string()),
  communicationFailures: z.number().int().nonnegative(),
  objectivesCompleted: z.number().int().nonnegative(),
  objectivesFailed: z.number().int().nonnegative(),
  instructorAnnotations: z.array(z.string().uuid()),
});
export type AARReport = z.infer<typeof AARReportSchema>;

// ─── Audit Log ────────────────────────────────────────────────────────────────
export const AuditLogSchema = z.object({
  auditId: z.string().uuid(),
  userId: z.string().uuid(),
  action: z.string(),
  roomId: z.string().uuid().optional(),
  timestamp: z.string().datetime(),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
  ipAddress: z.string().optional(),
  requestId: z.string().optional(),
});
export type AuditLog = z.infer<typeof AuditLogSchema>;
